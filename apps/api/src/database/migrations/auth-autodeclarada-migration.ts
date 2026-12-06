/**
 * OAB AUTODECLARADA (D-035). Migration ADITIVA sobre a identidade global (D-034): apenas funcoes (CREATE OR REPLACE / novas) e dados do
 * proprio fluxo de cadastro. Nao altera tabelas de coleta, RLS, nem usuarios antigos (contas legadas continuam ACTIVE).
 *
 * Efeito: ao confirmar o e-mail (ou provar a caixa na recuperacao de senha) a conta sai de `onboarding_pending` (zero capabilities) para
 * `declared_lawyer` (somente leitura e simulacao). A verificacao manual continua existindo e prevalece: aprovar uma identidade REVOGA as
 * demais declaracoes da mesma inscricao. A declaracao continua sem valor de prova (`proves_ownership = false`).
 *
 * Comentarios em ASCII; textos com acento ficam como na migration anterior (o banco embutido e WIN1252, nao UTF-8 pleno: sem caracteres fora dele). Funcoes `authx_*` sao internas: sem GRANT para o papel da aplicacao.
 */
export const AUTH_AUTODECLARADA_MIGRATION_SQL = `
-- Capabilities do perfil declared_lawyer (paridade com DECLARED_LAWYER_CAPABILITIES, verificada em teste).
CREATE FUNCTION app_private.authx_declared_caps() RETURNS TEXT[]
LANGUAGE sql IMMUTABLE AS $$ SELECT ARRAY['client:read', 'deadline:create']::text[]; $$;

-- Volta o usuario ao perfil sem capabilities e desativa o advogado monitorado criado por ele (rejeicao ou revogacao).
CREATE FUNCTION app_private.authx_demote(p_tenant UUID, p_user UUID) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_pending UUID;
BEGIN
  SELECT id INTO v_pending FROM access_profiles WHERE tenant_id = p_tenant AND code = 'onboarding_pending';
  IF v_pending IS NOT NULL THEN
    UPDATE memberships SET profile_id = v_pending WHERE tenant_id = p_tenant AND user_id = p_user;
  END IF;
  UPDATE monitored_advocates SET status = 'INACTIVE', deactivated_at = now(), deactivated_by = p_user, deactivation_reason = 'CADASTRO_INCORRETO'
  WHERE tenant_id = p_tenant AND created_by = p_user AND status = 'ACTIVE';
END;
$$;

-- Ativa a conta com OAB autodeclarada: e-mail confirmado + declaracao registrada + pedido ainda pendente. Idempotente.
CREATE FUNCTION app_private.authx_activate_declared(p_identity UUID) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c oab_claims%ROWTYPE; v_declared UUID; v_pending UUID; v_rows INT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identities WHERE id = p_identity AND email_verified_at IS NOT NULL AND status = 'ACTIVE') THEN RETURN false; END IF;
  SELECT * INTO c FROM oab_claims WHERE identity_id = p_identity AND status = 'PENDING_IDENTITY_VERIFICATION' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM oab_declarations d WHERE d.claim_id = c.id) THEN RETURN false; END IF;
  SELECT id INTO v_declared FROM access_profiles WHERE tenant_id = c.tenant_id AND code = 'declared_lawyer';
  SELECT id INTO v_pending FROM access_profiles WHERE tenant_id = c.tenant_id AND code = 'onboarding_pending';
  IF v_declared IS NULL OR v_pending IS NULL THEN RETURN false; END IF;
  UPDATE memberships SET profile_id = v_declared WHERE tenant_id = c.tenant_id AND user_id = c.user_id AND profile_id = v_pending;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN RETURN false; END IF;
  INSERT INTO oab_verification_events (claim_id, action, before_status, after_status)
  VALUES (c.id, 'SELF_DECLARED_ACTIVATED', c.status, c.status);
  INSERT INTO audit_events (tenant_id, actor_user_id, action, entity, entity_id, result, origin, metadata)
  VALUES (c.tenant_id, c.user_id, 'oab.self_declared_activated', 'oab_claim', c.id::text, 'SUCCESS', 'self_signup',
          jsonb_build_object('provesOwnership', false, 'uf', c.uf, 'level', 'AUTODECLARADA'));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION app_private.authx_declared_caps() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.authx_demote(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.authx_activate_declared(UUID) FROM PUBLIC;

-- Estados: EMAIL_UNVERIFIED | ACTIVE_DECLARED | ACTIVE (verificada ou legado) | IDENTITY_REJECTED.
CREATE OR REPLACE FUNCTION app_private.auth_state_of_identity(p_identity UUID) RETURNS TEXT
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN i.onboarding_required = false THEN 'ACTIVE'
    WHEN i.email_verified_at IS NULL THEN 'EMAIL_UNVERIFIED'
    WHEN EXISTS (SELECT 1 FROM oab_claims c WHERE c.identity_id = i.id AND c.status = 'VERIFIED') THEN 'ACTIVE'
    WHEN EXISTS (SELECT 1 FROM oab_claims c WHERE c.identity_id = i.id AND c.status = 'PENDING_IDENTITY_VERIFICATION') THEN 'ACTIVE_DECLARED'
    ELSE 'IDENTITY_REJECTED' END
  FROM identities i WHERE i.id = p_identity;
$$;

-- Cadastro: igual ao anterior, mais o perfil declared_lawyer (somente leitura/simulacao) no espaco individual.
CREATE OR REPLACE FUNCTION app_private.auth_register(p_hash TEXT, p_decl_version TEXT, p_decl_sha TEXT, p_slug TEXT, p_solo_caps TEXT[])
RETURNS TABLE (o_identity_id UUID, o_user_id UUID, o_tenant_id UUID, o_email TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d signup_drafts%ROWTYPE; v_identity UUID; v_tenant UUID; v_user UUID; v_pending UUID; v_solo UUID; v_declared UUID; v_claim UUID;
BEGIN
  SELECT * INTO d FROM signup_drafts WHERE token_hash = p_hash AND expires_at > now() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DRAFT_INVALID' USING ERRCODE = 'P0001'; END IF;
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

-- Confirmacao de e-mail: alem de marcar a caixa como confirmada, ativa a conta com OAB autodeclarada (sem aprovacao manual).
CREATE OR REPLACE FUNCTION app_private.auth_email_verify(p_hash TEXT) RETURNS TABLE (o_outcome TEXT, o_identity_id UUID)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t auth_tokens%ROWTYPE;
BEGIN
  UPDATE auth_tokens SET consumed_at = now()
  WHERE token_hash = p_hash AND purpose = 'EMAIL_VERIFICATION' AND consumed_at IS NULL AND expires_at > now()
  RETURNING * INTO t;
  IF FOUND THEN
    UPDATE identities SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = t.identity_id;
    PERFORM app_private.authx_activate_declared(t.identity_id);
    RETURN QUERY SELECT 'OK'::text, t.identity_id;
    RETURN;
  END IF;
  SELECT * INTO t FROM auth_tokens WHERE token_hash = p_hash AND purpose = 'EMAIL_VERIFICATION';
  IF NOT FOUND THEN RETURN QUERY SELECT 'INVALID'::text, NULL::uuid; RETURN; END IF;
  RETURN QUERY SELECT (CASE WHEN t.consumed_at IS NOT NULL THEN 'USED' ELSE 'EXPIRED' END)::text, NULL::uuid;
END;
$$;

-- Recuperacao de senha tambem prova a caixa de e-mail: mesma ativacao.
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
  UPDATE auth_sessions SET revoked_at = now(), revoked_reason = 'PASSWORD_RESET' WHERE identity_id = t.identity_id AND revoked_at IS NULL;
  RETURN QUERY SELECT 'OK'::text, t.identity_id;
END;
$$;

-- Descoberta: a inscricao (cifrada) sai para quem tem e-mail confirmado e pedido PENDENTE (autodeclarada) ou VERIFICADO. Nunca REJECTED/REVOKED.
CREATE FUNCTION app_private.auth_active_claim_cipher(p_identity UUID)
RETURNS TABLE (uf TEXT, key_id TEXT, oab_ciphertext TEXT, claim_status TEXT)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.uf::text, c.key_id, c.oab_ciphertext, c.status
  FROM oab_claims c JOIN identities i ON i.id = c.identity_id
  WHERE c.identity_id = p_identity AND c.status IN ('PENDING_IDENTITY_VERIFICATION', 'VERIFIED') AND c.oab_ciphertext IS NOT NULL AND i.email_verified_at IS NOT NULL;
$$;

-- Painel do revisor: acrescenta quantas OUTRAS declaracoes abertas existem para a mesma inscricao (duplicidade).
DROP FUNCTION app_private.auth_review_list(UUID);
CREATE FUNCTION app_private.auth_review_list(p_reviewer UUID)
RETURNS TABLE (claim_id UUID, uf TEXT, oab_hint TEXT, reference_name TEXT, name_source TEXT, created_at TIMESTAMPTZ, email_verified BOOLEAN, evidence_count BIGINT, duplicates INT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM app_private.auth_assert_reviewer(p_reviewer);
  RETURN QUERY SELECT c.id, c.uf::text, c.oab_hint, c.reference_name, c.name_source, c.created_at, (i.email_verified_at IS NOT NULL),
    (SELECT count(*) FROM oab_verification_evidence e WHERE e.claim_id = c.id),
    (SELECT count(*)::int FROM oab_claims o WHERE o.uf = c.uf AND o.global_hmac = c.global_hmac AND o.id <> c.id AND o.status IN ('PENDING_IDENTITY_VERIFICATION', 'VERIFIED'))
  FROM oab_claims c JOIN identities i ON i.id = c.identity_id WHERE c.status = 'PENDING_IDENTITY_VERIFICATION' ORDER BY c.created_at LIMIT 100;
END;
$$;

-- Decisao do revisor (a politica continua avaliada pela aplicacao sob o mesmo bloqueio). Aprovar PREVALECE: revoga as demais declaracoes
-- abertas da mesma inscricao. Rejeitar: rebaixa a conta (perfil sem capabilities), anula a cifra e desativa o advogado monitorado criado pela descoberta.
CREATE OR REPLACE FUNCTION app_private.auth_review_decide(p_reviewer UUID, p_claim UUID, p_decision TEXT, p_justification TEXT, p_evidence UUID[],
                                               p_adv_hmac TEXT, p_adv_key TEXT, p_adv_hint TEXT, p_display_name TEXT) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c oab_claims%ROWTYPE; o oab_claims%ROWTYPE; v_after TEXT;
BEGIN
  PERFORM app_private.auth_assert_reviewer(p_reviewer);
  SELECT * INTO c FROM oab_claims WHERE id = p_claim FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLAIM_NOT_FOUND' USING ERRCODE = 'P0001'; END IF;
  IF c.status <> 'PENDING_IDENTITY_VERIFICATION' THEN RAISE EXCEPTION 'CLAIM_NOT_PENDING' USING ERRCODE = 'P0001'; END IF;
  IF p_decision = 'APROVAR' THEN
    v_after := 'VERIFIED';
    FOR o IN SELECT * FROM oab_claims WHERE uf = c.uf AND global_hmac = c.global_hmac AND id <> c.id AND status = 'PENDING_IDENTITY_VERIFICATION' ORDER BY id FOR UPDATE LOOP
      UPDATE oab_claims SET status = 'REVOKED', decided_at = now(), oab_ciphertext = NULL WHERE id = o.id;
      PERFORM app_private.authx_demote(o.tenant_id, o.user_id);
      INSERT INTO oab_verification_events (claim_id, actor_identity_id, action, justification, before_status, after_status)
      VALUES (o.id, p_reviewer, 'SUPERSEDED_BY_VERIFIED', 'Outra identidade foi verificada de forma independente para esta inscrição.', o.status, 'REVOKED');
      INSERT INTO audit_events (tenant_id, actor_user_id, action, entity, entity_id, result, origin, metadata)
      VALUES (o.tenant_id, NULL, 'oab.declaration_revoked', 'oab_claim', o.id::text, 'SUCCESS', 'human_review', jsonb_build_object('reason', 'SUPERSEDED_BY_VERIFIED', 'uf', o.uf));
    END LOOP;
    UPDATE oab_claims SET status = 'VERIFIED', decided_at = now() WHERE id = c.id;
    UPDATE memberships SET profile_id = (SELECT id FROM access_profiles WHERE tenant_id = c.tenant_id AND code = 'solo_lawyer') WHERE user_id = c.user_id AND tenant_id = c.tenant_id;
    INSERT INTO monitored_advocates (tenant_id, uf, identity_hmac, key_id, canon_version, oab_hint, created_by)
    VALUES (c.tenant_id, c.uf, p_adv_hmac, p_adv_key, 1, p_adv_hint, c.user_id) ON CONFLICT DO NOTHING;
    IF p_display_name IS NOT NULL THEN UPDATE users SET display_name = p_display_name, updated_at = now() WHERE id = c.user_id; END IF;
  ELSE
    v_after := 'REJECTED';
    UPDATE oab_claims SET status = 'REJECTED', decided_at = now(), oab_ciphertext = NULL WHERE id = c.id;
    PERFORM app_private.authx_demote(c.tenant_id, c.user_id);
  END IF;
  INSERT INTO oab_verification_events (claim_id, actor_identity_id, action, evidence_ids, justification, before_status, after_status)
  VALUES (c.id, p_reviewer, CASE WHEN p_decision = 'APROVAR' THEN 'APPROVED' ELSE 'REJECTED' END, p_evidence, p_justification, c.status, v_after);
  INSERT INTO audit_events (tenant_id, actor_user_id, action, entity, entity_id, result, origin, metadata)
  VALUES (c.tenant_id, NULL, CASE WHEN p_decision = 'APROVAR' THEN 'oab.verification_approved' ELSE 'oab.verification_rejected' END, 'oab_claim', c.id::text, 'SUCCESS', 'human_review',
          jsonb_build_object('evidenceCount', COALESCE(array_length(p_evidence, 1), 0), 'uf', c.uf));
  RETURN v_after;
END;
$$;

-- Contas ja cadastradas (pendentes): garante o perfil declared_lawyer e ativa quem ja confirmou o e-mail.
DO $$
DECLARE t RECORD; v_declared UUID; r RECORD;
BEGIN
  FOR t IN SELECT DISTINCT c.tenant_id FROM oab_claims c WHERE EXISTS (SELECT 1 FROM access_profiles p WHERE p.tenant_id = c.tenant_id AND p.code = 'onboarding_pending') LOOP
    SELECT id INTO v_declared FROM access_profiles WHERE tenant_id = t.tenant_id AND code = 'declared_lawyer';
    IF v_declared IS NULL THEN
      INSERT INTO access_profiles (tenant_id, code, name) VALUES (t.tenant_id, 'declared_lawyer', 'Advogado (OAB autodeclarada)') RETURNING id INTO v_declared;
    END IF;
    INSERT INTO profile_capabilities (profile_id, capability) SELECT v_declared, unnest(app_private.authx_declared_caps()) ON CONFLICT DO NOTHING;
  END LOOP;
  FOR r IN SELECT c.identity_id FROM oab_claims c JOIN identities i ON i.id = c.identity_id WHERE c.status = 'PENDING_IDENTITY_VERIFICATION' AND i.email_verified_at IS NOT NULL LOOP
    PERFORM app_private.authx_activate_declared(r.identity_id);
  END LOOP;
END $$;

DO $$
DECLARE f RECORD;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'app_private' AND starts_with(p.proname, 'auth_') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO juridico_app', f.sig);
  END LOOP;
END $$;
`;
