/**
 * Endurecimento ADITIVO da identidade global (revisao adversarial da integracao, #64). So CREATE OR REPLACE de funcoes;
 * nao altera tabelas nem dados. As migrations de identidade ja aplicadas nao sao editadas (checksum).
 *  1. auth_register: e-mail que ja pertence a uma conta ANTIGA (users sem identidade) e tratado como existente. Antes, um
 *     terceiro criava identidade com a propria senha; o login do dono contava falhas e bloqueava a conta; e a recuperacao
 *     de senha vinculava as contas do dono a identidade do terceiro.
 *  2. auth_password_reset e auth_sessions_revoke_all: revogam tambem as sessoes emitidas sem identidade (porta antiga)
 *     dos usuarios vinculados a identidade; recuperar a conta expulsa quem estava dentro.
 */
export const AUTH_HARDENING_MIGRATION_SQL = `
CREATE OR REPLACE FUNCTION app_private.auth_register(p_hash TEXT, p_decl_version TEXT, p_decl_sha TEXT, p_slug TEXT, p_solo_caps TEXT[])
RETURNS TABLE (o_identity_id UUID, o_user_id UUID, o_tenant_id UUID, o_email TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d signup_drafts%ROWTYPE; v_identity UUID; v_tenant UUID; v_user UUID; v_pending UUID; v_solo UUID; v_declared UUID; v_claim UUID;
BEGIN
  SELECT * INTO d FROM signup_drafts WHERE token_hash = p_hash AND expires_at > now() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DRAFT_INVALID' USING ERRCODE = 'P0001'; END IF;
  -- E-mail de conta ANTIGA (sem identidade) conta como e-mail existente: ninguem ocupa o e-mail de outra pessoa com a
  -- propria senha (o dono migra pelo login com a senha antiga ou pela recuperacao de senha).
  IF EXISTS (SELECT 1 FROM users WHERE lower(email) = d.email_normalized) THEN
    DELETE FROM signup_drafts WHERE id = d.id;
    RETURN QUERY SELECT NULL::uuid, NULL::uuid, NULL::uuid, d.email_normalized;
    RETURN;
  END IF;
  INSERT INTO identities (email_normalized, password_hash, onboarding_required) VALUES (d.email_normalized, d.password_hash, true)
  ON CONFLICT (email_normalized) DO NOTHING RETURNING id INTO v_identity;
  IF v_identity IS NULL THEN
    DELETE FROM signup_drafts WHERE id = d.id;
    RETURN QUERY SELECT NULL::uuid, NULL::uuid, NULL::uuid, d.email_normalized;
    RETURN;
  END IF;
  INSERT INTO tenants (slug, name) VALUES (p_slug, 'Espaço individual') RETURNING id INTO v_tenant;
  INSERT INTO users (tenant_id, email, password_hash, display_name, identity_id)
  VALUES (v_tenant, d.email_normalized, '!', COALESCE(d.reference_name, split_part(d.email_normalized, '@', 1)), v_identity) RETURNING id INTO v_user;
  INSERT INTO access_profiles (tenant_id, code, name) VALUES (v_tenant, 'onboarding_pending', 'Cadastro pendente de confirmação') RETURNING id INTO v_pending;
  INSERT INTO access_profiles (tenant_id, code, name) VALUES (v_tenant, 'declared_lawyer', 'Advogado (OAB autodeclarada)') RETURNING id INTO v_declared;
  INSERT INTO access_profiles (tenant_id, code, name) VALUES (v_tenant, 'solo_lawyer', 'Advogado (espaço individual)') RETURNING id INTO v_solo;
  INSERT INTO profile_capabilities (profile_id, capability) SELECT v_declared, unnest(app_private.authx_declared_caps());
  INSERT INTO profile_capabilities (profile_id, capability) SELECT v_solo, unnest(p_solo_caps);
  INSERT INTO memberships (tenant_id, user_id, profile_id) VALUES (v_tenant, v_user, v_pending);
  INSERT INTO oab_claims (identity_id, tenant_id, user_id, uf, global_hmac, key_id, oab_hint, oab_ciphertext, reference_name, name_source)
  VALUES (v_identity, v_tenant, v_user, d.uf, d.global_hmac, d.key_id, d.oab_hint, d.oab_ciphertext, d.reference_name, d.name_source) RETURNING id INTO v_claim;
  INSERT INTO oab_declarations (claim_id, text_version, text_sha256) VALUES (v_claim, p_decl_version, p_decl_sha);
  INSERT INTO oab_verification_events (claim_id, action, after_status) VALUES (v_claim, 'DECLARATION_RECORDED', 'PENDING_IDENTITY_VERIFICATION');
  INSERT INTO audit_events (tenant_id, actor_user_id, action, entity, entity_id, result, origin, metadata)
  VALUES (v_tenant, v_user, 'identity.registered', 'user', v_user::text, 'SUCCESS', 'self_signup', '{}'::jsonb),
         (v_tenant, v_user, 'oab.declaration_recorded', 'oab_claim', v_claim::text, 'SUCCESS', 'user_declaration',
          jsonb_build_object('textVersion', p_decl_version, 'provesOwnership', false, 'uf', d.uf));
  DELETE FROM signup_drafts WHERE id = d.id;
  RETURN QUERY SELECT v_identity, v_user, v_tenant, d.email_normalized;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.auth_password_reset(p_hash TEXT, p_new_hash TEXT) RETURNS TABLE (o_outcome TEXT, o_identity_id UUID)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t auth_tokens%ROWTYPE;
BEGIN
  UPDATE auth_tokens SET consumed_at = now()
  WHERE token_hash = p_hash AND purpose = 'PASSWORD_RESET' AND consumed_at IS NULL AND expires_at > now()
  RETURNING * INTO t;
  IF NOT FOUND THEN
    SELECT * INTO t FROM auth_tokens WHERE token_hash = p_hash AND purpose = 'PASSWORD_RESET';
    IF NOT FOUND THEN RETURN QUERY SELECT 'INVALID'::text, NULL::uuid; RETURN; END IF;
    RETURN QUERY SELECT (CASE WHEN t.consumed_at IS NOT NULL THEN 'USED' ELSE 'EXPIRED' END)::text, NULL::uuid;
    RETURN;
  END IF;
  UPDATE identities SET password_hash = p_new_hash, password_changed_at = now(), failed_attempts = 0, locked_until = NULL,
    email_verified_at = COALESCE(email_verified_at, now()) WHERE id = t.identity_id;
  UPDATE users SET identity_id = t.identity_id, password_hash = '!', updated_at = now()
  WHERE identity_id IS NULL AND lower(email) = (SELECT email_normalized FROM identities WHERE id = t.identity_id);
  PERFORM app_private.authx_activate_declared(t.identity_id);
  UPDATE auth_sessions SET revoked_at = now(), revoked_reason = 'PASSWORD_RESET'
  WHERE revoked_at IS NULL AND (identity_id = t.identity_id OR user_id IN (SELECT id FROM users WHERE identity_id = t.identity_id));
  RETURN QUERY SELECT 'OK'::text, t.identity_id;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.auth_sessions_revoke_all(p_identity UUID, p_except UUID, p_reason TEXT) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE auth_sessions SET revoked_at = now(), revoked_reason = p_reason
  WHERE revoked_at IS NULL AND jti IS DISTINCT FROM p_except
    AND (identity_id = p_identity OR user_id IN (SELECT id FROM users WHERE identity_id = p_identity));
$$;
`;
