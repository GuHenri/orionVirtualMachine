/**
 * OAB CONFIRMADA NO CADASTRO (D-040, ADR 017). Migration ADITIVA: so redefine funcoes (CREATE OR REPLACE) e promove contas ja ativas.
 * Reverte o perfil restrito do D-030: a pessoa que confirmou o nome associado a OAB (declaracao de titularidade) e o e-mail passa a ter
 * o perfil completo `solo_lawyer` no espaco individual, sem aprovacao manual. A declaracao continua registrada como tal
 * (`proves_ownership = false`): e uma decisao de produto com risco aceito, nao uma prova.
 *
 * Mantido: a verificacao independente continua disponivel e PREVALECE (aprovar revoga as demais declaracoes da mesma inscricao e rebaixa
 * essas contas); rejeitar rebaixa a conta. Excecao: se a inscricao JA foi verificada para outra identidade, a conta nova fica no perfil
 * restrito (`declared_lawyer`, estado ACTIVE_DECLARED) ate a revisao.
 *
 * Comentarios em ASCII (banco embutido WIN1252). Funcoes `authx_*` sao internas: sem GRANT para o papel da aplicacao.
 */
export const AUTH_OAB_CONFIRMADA_MIGRATION_SQL = `
CREATE OR REPLACE FUNCTION app_private.authx_activate_declared(p_identity UUID) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c oab_claims%ROWTYPE; v_target UUID; v_pending UUID; v_rows INT; v_taken BOOLEAN; v_level TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identities WHERE id = p_identity AND email_verified_at IS NOT NULL AND status = 'ACTIVE') THEN RETURN false; END IF;
  SELECT * INTO c FROM oab_claims WHERE identity_id = p_identity AND status = 'PENDING_IDENTITY_VERIFICATION' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM oab_declarations d WHERE d.claim_id = c.id) THEN RETURN false; END IF;
  v_taken := EXISTS (SELECT 1 FROM oab_claims o WHERE o.uf = c.uf AND o.global_hmac = c.global_hmac AND o.id <> c.id AND o.status = 'VERIFIED');
  v_level := CASE WHEN v_taken THEN 'AUTODECLARADA' ELSE 'NOME_CONFIRMADO' END;
  SELECT id INTO v_target FROM access_profiles WHERE tenant_id = c.tenant_id AND code = CASE WHEN v_taken THEN 'declared_lawyer' ELSE 'solo_lawyer' END;
  SELECT id INTO v_pending FROM access_profiles WHERE tenant_id = c.tenant_id AND code = 'onboarding_pending';
  IF v_target IS NULL OR v_pending IS NULL THEN RETURN false; END IF;
  UPDATE memberships SET profile_id = v_target WHERE tenant_id = c.tenant_id AND user_id = c.user_id AND profile_id = v_pending;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN RETURN false; END IF;
  INSERT INTO oab_verification_events (claim_id, action, before_status, after_status)
  VALUES (c.id, CASE WHEN v_taken THEN 'SELF_DECLARED_ACTIVATED' ELSE 'NAME_CONFIRMED_ACTIVATED' END, c.status, c.status);
  INSERT INTO audit_events (tenant_id, actor_user_id, action, entity, entity_id, result, origin, metadata)
  VALUES (c.tenant_id, c.user_id, CASE WHEN v_taken THEN 'oab.self_declared_activated' ELSE 'oab.name_confirmed_activated' END, 'oab_claim', c.id::text,
          'SUCCESS', 'self_signup', jsonb_build_object('provesOwnership', false, 'uf', c.uf, 'level', v_level));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION app_private.authx_activate_declared(UUID) FROM PUBLIC;

-- Estados: ACTIVE agora inclui o pedido pendente cuja conta ja recebeu o perfil completo (nome confirmado no cadastro).
CREATE OR REPLACE FUNCTION app_private.auth_state_of_identity(p_identity UUID) RETURNS TEXT
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN i.onboarding_required = false THEN 'ACTIVE'
    WHEN i.email_verified_at IS NULL THEN 'EMAIL_UNVERIFIED'
    WHEN EXISTS (SELECT 1 FROM oab_claims c WHERE c.identity_id = i.id AND c.status = 'VERIFIED') THEN 'ACTIVE'
    WHEN EXISTS (SELECT 1 FROM oab_claims c JOIN memberships m ON m.tenant_id = c.tenant_id AND m.user_id = c.user_id
                 JOIN access_profiles p ON p.id = m.profile_id
                 WHERE c.identity_id = i.id AND c.status = 'PENDING_IDENTITY_VERIFICATION' AND p.code = 'solo_lawyer') THEN 'ACTIVE'
    WHEN EXISTS (SELECT 1 FROM oab_claims c WHERE c.identity_id = i.id AND c.status = 'PENDING_IDENTITY_VERIFICATION') THEN 'ACTIVE_DECLARED'
    ELSE 'IDENTITY_REJECTED' END
  FROM identities i WHERE i.id = p_identity;
$$;

-- Contas ja ativas como autodeclaradas: promove ao perfil completo, salvo inscricao ja verificada para outra identidade.
DO $$
DECLARE c RECORD; v_solo UUID;
BEGIN
  FOR c IN SELECT oc.id, oc.tenant_id, oc.user_id, oc.uf FROM oab_claims oc
           JOIN memberships m ON m.tenant_id = oc.tenant_id AND m.user_id = oc.user_id
           JOIN access_profiles p ON p.id = m.profile_id
           WHERE oc.status = 'PENDING_IDENTITY_VERIFICATION' AND p.code = 'declared_lawyer'
             AND NOT EXISTS (SELECT 1 FROM oab_claims o WHERE o.uf = oc.uf AND o.global_hmac = oc.global_hmac AND o.id <> oc.id AND o.status = 'VERIFIED')
  LOOP
    SELECT id INTO v_solo FROM access_profiles WHERE tenant_id = c.tenant_id AND code = 'solo_lawyer';
    CONTINUE WHEN v_solo IS NULL;
    UPDATE memberships SET profile_id = v_solo WHERE tenant_id = c.tenant_id AND user_id = c.user_id;
    INSERT INTO oab_verification_events (claim_id, action, before_status, after_status)
    VALUES (c.id, 'NAME_CONFIRMED_ACTIVATED', 'PENDING_IDENTITY_VERIFICATION', 'PENDING_IDENTITY_VERIFICATION');
    INSERT INTO audit_events (tenant_id, actor_user_id, action, entity, entity_id, result, origin, metadata)
    VALUES (c.tenant_id, c.user_id, 'oab.name_confirmed_activated', 'oab_claim', c.id::text, 'SUCCESS', 'self_signup',
            jsonb_build_object('provesOwnership', false, 'uf', c.uf, 'level', 'NOME_CONFIRMADO', 'backfill', true));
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
