/**
 * Identidade global, sessões revogáveis, tokens de uso único, rascunho de cadastro e verificação independente da OAB (D-034).
 * Migration ADITIVA: não altera funções existentes (find_login, outbox, coleta), não concede nenhuma capability e não modifica
 * usuários existentes (a coluna nova é nula; contas antigas continuam ACTIVE e seguem autenticando como antes).
 *
 * Tabelas GLOBAIS (sem tenant): sem GRANT para os papéis de runtime. O acesso é só por funções `app_private.auth_*`
 * (SECURITY DEFINER, search_path fixo), como em `find_login`. Nenhuma coluna guarda senha, token ou OAB em texto puro:
 * senha = bcrypt, token = SHA-256, OAB = HMAC global + dica de 3 caracteres + cifra AES-GCM temporária (chave derivada do chaveiro).
 */
export const AUTH_MIGRATION_SQL = `
CREATE TABLE identities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email_normalized TEXT NOT NULL UNIQUE CHECK (email_normalized = lower(email_normalized) AND char_length(email_normalized) BETWEEN 3 AND 254),
  password_hash TEXT NOT NULL,
  email_verified_at TIMESTAMPTZ,
  -- false = conta antiga migrada: continua ACTIVE sem onboarding (preserva usuários existentes).
  onboarding_required BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE users ADD COLUMN identity_id UUID REFERENCES identities(id);
CREATE INDEX users_identity_idx ON users (identity_id) WHERE identity_id IS NOT NULL;

-- O papel da aplicação nunca vincula nem desvincula identidade: só as funções auth_* (dono) podem.
CREATE FUNCTION app_private.guard_users_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'juridico_app' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.identity_id IS NOT NULL THEN RAISE EXCEPTION 'IDENTITY_LINK_FORBIDDEN' USING ERRCODE = '42501'; END IF;
    ELSIF NEW.identity_id IS DISTINCT FROM OLD.identity_id THEN
      RAISE EXCEPTION 'IDENTITY_LINK_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER users_identity_guard BEFORE INSERT OR UPDATE ON users FOR EACH ROW EXECUTE FUNCTION app_private.guard_users_identity();

CREATE TABLE auth_sessions (
  jti UUID PRIMARY KEY,
  identity_id UUID REFERENCES identities(id),
  scope TEXT NOT NULL CHECK (scope IN ('TENANT', 'IDENTITY')),
  user_id UUID,
  tenant_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  CHECK ((scope = 'TENANT') = (user_id IS NOT NULL AND tenant_id IS NOT NULL)),
  CHECK (scope = 'TENANT' OR identity_id IS NOT NULL)
);
CREATE INDEX auth_sessions_identity_idx ON auth_sessions (identity_id) WHERE revoked_at IS NULL;

CREATE TABLE auth_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id UUID NOT NULL REFERENCES identities(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('EMAIL_VERIFICATION', 'PASSWORD_RESET')),
  token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE signup_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  email_normalized TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  uf CHAR(2) NOT NULL CHECK (uf ~ '^[A-Z]{2}$'),
  global_hmac TEXT NOT NULL CHECK (global_hmac ~ '^[0-9a-f]{64}$'),
  key_id TEXT NOT NULL CHECK (key_id ~ '^[A-Za-z0-9_-]{1,32}$'),
  oab_hint TEXT NOT NULL CHECK (char_length(oab_hint) BETWEEN 1 AND 3),
  oab_ciphertext TEXT NOT NULL,
  reference_name TEXT,
  name_source TEXT NOT NULL CHECK (name_source IN ('DJEN_REFERENCE', 'NONE')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE oab_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id UUID NOT NULL REFERENCES identities(id),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  user_id UUID NOT NULL,
  uf CHAR(2) NOT NULL CHECK (uf ~ '^[A-Z]{2}$'),
  global_hmac TEXT NOT NULL CHECK (global_hmac ~ '^[0-9a-f]{64}$'),
  key_id TEXT NOT NULL CHECK (key_id ~ '^[A-Za-z0-9_-]{1,32}$'),
  oab_hint TEXT NOT NULL CHECK (char_length(oab_hint) BETWEEN 1 AND 3),
  -- Cifra temporária: serve ao revisor (consulta no cadastro oficial) e à descoberta pedida pelo titular verificado. Anulada se REJECTED/REVOKED.
  oab_ciphertext TEXT,
  reference_name TEXT,
  name_source TEXT NOT NULL CHECK (name_source IN ('DJEN_REFERENCE', 'NONE', 'CNA_OFFICIAL')),
  status TEXT NOT NULL DEFAULT 'PENDING_IDENTITY_VERIFICATION' CHECK (status IN ('PENDING_IDENTITY_VERIFICATION', 'VERIFIED', 'REJECTED', 'REVOKED')),
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, tenant_id) REFERENCES users (id, tenant_id)
);
-- No máximo UMA identidade verificada por inscrição (UF + HMAC global); vários pedidos pendentes são permitidos e o revisor vê o conflito.
CREATE UNIQUE INDEX oab_claims_verified_uq ON oab_claims (uf, global_hmac) WHERE status = 'VERIFIED';
CREATE UNIQUE INDEX oab_claims_open_identity_uq ON oab_claims (identity_id) WHERE status IN ('PENDING_IDENTITY_VERIFICATION', 'VERIFIED');
CREATE INDEX oab_claims_pending_idx ON oab_claims (created_at) WHERE status = 'PENDING_IDENTITY_VERIFICATION';

-- A declaração é indício, nunca prova de titularidade.
CREATE TABLE oab_declarations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id UUID NOT NULL REFERENCES oab_claims(id),
  text_version TEXT NOT NULL,
  text_sha256 TEXT NOT NULL CHECK (text_sha256 ~ '^[0-9a-f]{64}$'),
  declared_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  proves_ownership BOOLEAN NOT NULL DEFAULT false CHECK (proves_ownership = false)
);

CREATE TABLE platform_reviewers (
  identity_id UUID PRIMARY KEY REFERENCES identities(id),
  active BOOLEAN NOT NULL DEFAULT true,
  granted_by TEXT NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE oab_verification_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id UUID NOT NULL REFERENCES oab_claims(id),
  kind TEXT NOT NULL CHECK (kind IN ('REVIEWER_OFFICIAL_CONSULT', 'OFFICIAL_REGISTRY_MATCH', 'ICP_BRASIL_SIGNATURE')),
  recorded_by UUID REFERENCES identities(id),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload JSONB NOT NULL,
  content_sha256 TEXT NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$')
);
CREATE INDEX oab_evidence_claim_idx ON oab_verification_evidence (claim_id);

CREATE TABLE oab_verification_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id UUID NOT NULL REFERENCES oab_claims(id),
  actor_identity_id UUID REFERENCES identities(id),
  action TEXT NOT NULL,
  evidence_ids UUID[] NOT NULL DEFAULT '{}',
  justification TEXT,
  before_status TEXT,
  after_status TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE FUNCTION app_private.oab_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'OAB_EVENTS_APPEND_ONLY' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER oab_events_no_update BEFORE UPDATE OR DELETE ON oab_verification_events FOR EACH ROW EXECUTE FUNCTION app_private.oab_events_append_only();

REVOKE ALL ON identities, auth_sessions, auth_tokens, signup_drafts, oab_claims, oab_declarations, platform_reviewers, oab_verification_evidence, oab_verification_events FROM PUBLIC, juridico_app, juridico_worker;

-- ------------- identidade e login -------------
CREATE FUNCTION app_private.auth_find_identity(p_email TEXT)
RETURNS TABLE (id UUID, password_hash TEXT, status TEXT, locked_until TIMESTAMPTZ, onboarding_required BOOLEAN, email_verified_at TIMESTAMPTZ)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT i.id, i.password_hash, i.status, i.locked_until, i.onboarding_required, i.email_verified_at FROM identities i WHERE i.email_normalized = lower(p_email);
$$;

CREATE FUNCTION app_private.auth_legacy_users(p_email TEXT)
RETURNS TABLE (user_id UUID, tenant_id UUID, password_hash TEXT)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, u.tenant_id, u.password_hash FROM users u JOIN tenants t ON t.id = u.tenant_id
  WHERE lower(u.email) = lower(p_email) AND u.identity_id IS NULL AND u.status = 'ACTIVE' AND t.status = 'ACTIVE';
$$;

CREATE FUNCTION app_private.auth_create_identity(p_email TEXT, p_hash TEXT, p_onboarding BOOLEAN, p_verified BOOLEAN)
RETURNS UUID LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO identities (email_normalized, password_hash, onboarding_required, email_verified_at)
  VALUES (lower(p_email), p_hash, p_onboarding, CASE WHEN p_verified THEN now() END)
  ON CONFLICT (email_normalized) DO NOTHING RETURNING id;
$$;

-- Só vincula usuário antigo de MESMO e-mail ainda sem identidade; a senha antiga deixa de valer (a da identidade é a única).
CREATE FUNCTION app_private.auth_link_legacy(p_identity UUID, p_user UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_rows INT;
BEGIN
  UPDATE users SET identity_id = p_identity, password_hash = '!', updated_at = now()
  WHERE id = p_user AND identity_id IS NULL AND lower(email) = (SELECT email_normalized FROM identities WHERE id = p_identity);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END;
$$;

CREATE FUNCTION app_private.auth_identity_of_user(p_user UUID) RETURNS UUID
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT identity_id FROM users WHERE id = p_user; $$;

CREATE FUNCTION app_private.auth_login_failed(p_identity UUID) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE identities SET failed_attempts = failed_attempts + 1,
    locked_until = CASE WHEN failed_attempts + 1 >= 5 THEN now() + make_interval(mins => LEAST(30, (2 ^ LEAST(failed_attempts + 1 - 5, 5))::int)) ELSE locked_until END
  WHERE id = p_identity;
$$;

CREATE FUNCTION app_private.auth_login_ok(p_identity UUID) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE identities SET failed_attempts = 0, locked_until = NULL WHERE id = p_identity;
$$;

CREATE FUNCTION app_private.auth_workspaces(p_identity UUID)
RETURNS TABLE (membership_id UUID, user_id UUID, tenant_id UUID, tenant_name TEXT, profile_code TEXT, display_name TEXT)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.id, u.id, u.tenant_id, t.name, p.code, u.display_name
  FROM users u JOIN tenants t ON t.id = u.tenant_id
  JOIN memberships m ON m.user_id = u.id AND m.tenant_id = u.tenant_id
  JOIN access_profiles p ON p.id = m.profile_id
  WHERE u.identity_id = p_identity AND u.status = 'ACTIVE' AND t.status = 'ACTIVE'
  ORDER BY t.name, m.id;
$$;

CREATE FUNCTION app_private.auth_state_of_identity(p_identity UUID) RETURNS TEXT
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN i.onboarding_required = false THEN 'ACTIVE'
    WHEN i.email_verified_at IS NULL THEN 'EMAIL_UNVERIFIED'
    WHEN NOT EXISTS (SELECT 1 FROM oab_claims c WHERE c.identity_id = i.id AND c.status = 'VERIFIED') THEN 'IDENTITY_PENDING'
    ELSE 'ACTIVE' END
  FROM identities i WHERE i.id = p_identity;
$$;

-- Conta antiga (sem identidade) = ACTIVE: nada muda para quem já existe.
CREATE FUNCTION app_private.auth_state_of_user(p_user UUID) RETURNS TEXT
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE((SELECT app_private.auth_state_of_identity(u.identity_id) FROM users u WHERE u.id = p_user AND u.identity_id IS NOT NULL), 'ACTIVE');
$$;

-- ------------- sessões revogáveis -------------
CREATE FUNCTION app_private.auth_session_create(p_jti UUID, p_identity UUID, p_scope TEXT, p_user UUID, p_tenant UUID, p_expires TIMESTAMPTZ) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO auth_sessions (jti, identity_id, scope, user_id, tenant_id, expires_at) VALUES (p_jti, p_identity, p_scope, p_user, p_tenant, p_expires);
$$;

CREATE FUNCTION app_private.auth_session_active(p_jti UUID) RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth_sessions s LEFT JOIN identities i ON i.id = s.identity_id
    WHERE s.jti = p_jti AND s.revoked_at IS NULL AND s.expires_at > now() AND (s.identity_id IS NULL OR i.status = 'ACTIVE')
  );
$$;

CREATE FUNCTION app_private.auth_session_revoke(p_jti UUID, p_reason TEXT) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE auth_sessions SET revoked_at = now(), revoked_reason = p_reason WHERE jti = p_jti AND revoked_at IS NULL;
$$;

CREATE FUNCTION app_private.auth_sessions_revoke_all(p_identity UUID, p_except UUID, p_reason TEXT) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE auth_sessions SET revoked_at = now(), revoked_reason = p_reason WHERE identity_id = p_identity AND revoked_at IS NULL AND jti IS DISTINCT FROM p_except;
$$;

-- ------------- tokens de uso único -------------
CREATE FUNCTION app_private.auth_token_issue(p_identity UUID, p_purpose TEXT, p_hash TEXT, p_expires TIMESTAMPTZ) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE auth_tokens SET consumed_at = now() WHERE identity_id = p_identity AND purpose = p_purpose AND consumed_at IS NULL;
  INSERT INTO auth_tokens (identity_id, purpose, token_hash, expires_at) VALUES (p_identity, p_purpose, p_hash, p_expires);
END;
$$;

CREATE FUNCTION app_private.auth_identity_email(p_identity UUID) RETURNS TEXT
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT email_normalized FROM identities WHERE id = p_identity; $$;

CREATE FUNCTION app_private.auth_is_verified(p_identity UUID) RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT COALESCE((SELECT email_verified_at IS NOT NULL FROM identities WHERE id = p_identity), false); $$;

-- 'OK' (consumido agora) | 'EXPIRED' | 'USED' | 'INVALID'. O consumo é atômico: um token nunca é aceito duas vezes.
CREATE FUNCTION app_private.auth_email_verify(p_hash TEXT) RETURNS TABLE (o_outcome TEXT, o_identity_id UUID)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t auth_tokens%ROWTYPE;
BEGIN
  UPDATE auth_tokens SET consumed_at = now()
  WHERE token_hash = p_hash AND purpose = 'EMAIL_VERIFICATION' AND consumed_at IS NULL AND expires_at > now()
  RETURNING * INTO t;
  IF FOUND THEN
    UPDATE identities SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = t.identity_id;
    RETURN QUERY SELECT 'OK'::text, t.identity_id;
    RETURN;
  END IF;
  SELECT * INTO t FROM auth_tokens WHERE token_hash = p_hash AND purpose = 'EMAIL_VERIFICATION';
  IF NOT FOUND THEN RETURN QUERY SELECT 'INVALID'::text, NULL::uuid; RETURN; END IF;
  RETURN QUERY SELECT (CASE WHEN t.consumed_at IS NOT NULL THEN 'USED' ELSE 'EXPIRED' END)::text, NULL::uuid;
END;
$$;

-- Redefinição: provar o controle da caixa de e-mail troca a senha, confirma o e-mail, vincula as contas antigas de MESMO e-mail e revoga todas as sessões.
CREATE FUNCTION app_private.auth_password_reset(p_hash TEXT, p_new_hash TEXT) RETURNS TABLE (o_outcome TEXT, o_identity_id UUID)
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
  UPDATE auth_sessions SET revoked_at = now(), revoked_reason = 'PASSWORD_RESET' WHERE identity_id = t.identity_id AND revoked_at IS NULL;
  RETURN QUERY SELECT 'OK'::text, t.identity_id;
END;
$$;

-- Destino da recuperação: a identidade do e-mail; se só existirem contas antigas, cria a identidade (não confiável até provar a caixa).
CREATE FUNCTION app_private.auth_reset_target(p_email TEXT) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id UUID;
BEGIN
  SELECT id INTO v_id FROM identities WHERE email_normalized = lower(p_email) AND status = 'ACTIVE';
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  IF EXISTS (SELECT 1 FROM identities WHERE email_normalized = lower(p_email)) THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE lower(u.email) = lower(p_email) AND u.identity_id IS NULL AND u.status = 'ACTIVE' AND t.status = 'ACTIVE') THEN RETURN NULL; END IF;
  INSERT INTO identities (email_normalized, password_hash, onboarding_required) VALUES (lower(p_email), '!', false)
  ON CONFLICT (email_normalized) DO NOTHING RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- ------------- cadastro em duas telas -------------
CREATE FUNCTION app_private.auth_draft_create(p_hash TEXT, p_email TEXT, p_pw TEXT, p_uf TEXT, p_hmac TEXT, p_key TEXT, p_hint TEXT, p_cipher TEXT, p_name TEXT, p_source TEXT, p_expires TIMESTAMPTZ) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM signup_drafts WHERE expires_at < now();
  INSERT INTO signup_drafts (token_hash, email_normalized, password_hash, uf, global_hmac, key_id, oab_hint, oab_ciphertext, reference_name, name_source, expires_at)
  VALUES (p_hash, lower(p_email), p_pw, p_uf, p_hmac, p_key, p_hint, p_cipher, p_name, p_source, p_expires);
END;
$$;

CREATE FUNCTION app_private.auth_draft_delete(p_hash TEXT) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ DELETE FROM signup_drafts WHERE token_hash = p_hash; $$;

-- Cria, numa transação: identidade, espaço individual, usuário, perfis (pendente SEM capabilities + solo_lawyer não atribuído),
-- membership no perfil pendente, pedido de verificação da OAB e declaração. E-mail já existente: nada é criado (sem linhas).
CREATE FUNCTION app_private.auth_register(p_hash TEXT, p_decl_version TEXT, p_decl_sha TEXT, p_slug TEXT, p_solo_caps TEXT[])
RETURNS TABLE (o_identity_id UUID, o_user_id UUID, o_tenant_id UUID, o_email TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d signup_drafts%ROWTYPE; v_identity UUID; v_tenant UUID; v_user UUID; v_pending UUID; v_solo UUID; v_claim UUID;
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
  INSERT INTO access_profiles (tenant_id, code, name) VALUES (v_tenant, 'onboarding_pending', 'Cadastro pendente de verificação') RETURNING id INTO v_pending;
  INSERT INTO access_profiles (tenant_id, code, name) VALUES (v_tenant, 'solo_lawyer', 'Advogado (espaço individual)') RETURNING id INTO v_solo;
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

CREATE FUNCTION app_private.auth_claim_of_identity(p_identity UUID)
RETURNS TABLE (claim_id UUID, uf TEXT, oab_hint TEXT, status TEXT, reference_name TEXT, name_source TEXT, declared_version TEXT, declared_at TIMESTAMPTZ, created_at TIMESTAMPTZ)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.id, c.uf::text, c.oab_hint, c.status, c.reference_name, c.name_source, d.text_version, d.declared_at, c.created_at
  FROM oab_claims c LEFT JOIN oab_declarations d ON d.claim_id = c.id
  WHERE c.identity_id = p_identity ORDER BY c.created_at DESC LIMIT 1;
$$;

-- Dados para a descoberta do TITULAR VERIFICADO (a OAB só sai cifrada e só para claim VERIFIED).
CREATE FUNCTION app_private.auth_verified_claim_cipher(p_identity UUID)
RETURNS TABLE (uf TEXT, key_id TEXT, oab_ciphertext TEXT)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.uf::text, c.key_id, c.oab_ciphertext FROM oab_claims c WHERE c.identity_id = p_identity AND c.status = 'VERIFIED' AND c.oab_ciphertext IS NOT NULL;
$$;

-- ------------- verificação administrativa independente -------------
CREATE FUNCTION app_private.auth_is_reviewer(p_identity UUID) RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT EXISTS (SELECT 1 FROM platform_reviewers WHERE identity_id = p_identity AND active); $$;

CREATE FUNCTION app_private.auth_assert_reviewer(p_identity UUID) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT app_private.auth_is_reviewer(p_identity) THEN RAISE EXCEPTION 'NOT_REVIEWER' USING ERRCODE = '42501'; END IF;
END;
$$;

CREATE FUNCTION app_private.auth_review_list(p_reviewer UUID)
RETURNS TABLE (claim_id UUID, uf TEXT, oab_hint TEXT, reference_name TEXT, name_source TEXT, created_at TIMESTAMPTZ, email_verified BOOLEAN, evidence_count BIGINT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM app_private.auth_assert_reviewer(p_reviewer);
  RETURN QUERY SELECT c.id, c.uf::text, c.oab_hint, c.reference_name, c.name_source, c.created_at, (i.email_verified_at IS NOT NULL),
    (SELECT count(*) FROM oab_verification_evidence e WHERE e.claim_id = c.id)
  FROM oab_claims c JOIN identities i ON i.id = c.identity_id WHERE c.status = 'PENDING_IDENTITY_VERIFICATION' ORDER BY c.created_at LIMIT 100;
END;
$$;

CREATE FUNCTION app_private.auth_review_get(p_reviewer UUID, p_claim UUID, p_lock BOOLEAN)
RETURNS TABLE (claim_id UUID, identity_id UUID, tenant_id UUID, user_id UUID, uf TEXT, key_id TEXT, global_hmac TEXT, oab_hint TEXT, oab_ciphertext TEXT, reference_name TEXT, name_source TEXT, status TEXT,
               email_verified BOOLEAN, declared_version TEXT, declared_at TIMESTAMPTZ, conflicts INT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c oab_claims%ROWTYPE;
BEGIN
  PERFORM app_private.auth_assert_reviewer(p_reviewer);
  IF p_lock THEN SELECT * INTO c FROM oab_claims WHERE id = p_claim FOR UPDATE; ELSE SELECT * INTO c FROM oab_claims WHERE id = p_claim; END IF;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY SELECT c.id, c.identity_id, c.tenant_id, c.user_id, c.uf::text, c.key_id, c.global_hmac, c.oab_hint, c.oab_ciphertext, c.reference_name, c.name_source, c.status,
    (SELECT i.email_verified_at IS NOT NULL FROM identities i WHERE i.id = c.identity_id),
    (SELECT d.text_version FROM oab_declarations d WHERE d.claim_id = c.id ORDER BY d.declared_at DESC LIMIT 1),
    (SELECT d.declared_at FROM oab_declarations d WHERE d.claim_id = c.id ORDER BY d.declared_at DESC LIMIT 1),
    (SELECT count(*)::int FROM oab_claims o WHERE o.uf = c.uf AND o.global_hmac = c.global_hmac AND o.id <> c.id AND o.status IN ('PENDING_IDENTITY_VERIFICATION', 'VERIFIED'));
END;
$$;

CREATE FUNCTION app_private.auth_review_evidence(p_reviewer UUID, p_claim UUID)
RETURNS TABLE (id UUID, kind TEXT, recorded_by UUID, recorded_at TIMESTAMPTZ, payload JSONB, content_sha256 TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM app_private.auth_assert_reviewer(p_reviewer);
  RETURN QUERY SELECT e.id, e.kind, e.recorded_by, e.recorded_at, e.payload, e.content_sha256 FROM oab_verification_evidence e WHERE e.claim_id = p_claim ORDER BY e.recorded_at;
END;
$$;

CREATE FUNCTION app_private.auth_review_add_evidence(p_reviewer UUID, p_claim UUID, p_kind TEXT, p_payload JSONB, p_sha TEXT) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id UUID; v_status TEXT;
BEGIN
  PERFORM app_private.auth_assert_reviewer(p_reviewer);
  SELECT status INTO v_status FROM oab_claims WHERE id = p_claim;
  IF v_status IS DISTINCT FROM 'PENDING_IDENTITY_VERIFICATION' THEN RAISE EXCEPTION 'CLAIM_NOT_PENDING' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO oab_verification_evidence (claim_id, kind, recorded_by, payload, content_sha256) VALUES (p_claim, p_kind, p_reviewer, p_payload, p_sha) RETURNING id INTO v_id;
  INSERT INTO oab_verification_events (claim_id, actor_identity_id, action, evidence_ids, before_status, after_status)
  VALUES (p_claim, p_reviewer, 'EVIDENCE_RECORDED', ARRAY[v_id], v_status, v_status);
  RETURN v_id;
END;
$$;

-- Aplica a decisão (a política é avaliada pela aplicação sob o MESMO bloqueio da linha). Aprovar: verifica, promove o perfil do espaço
-- individual, cadastra o advogado monitorado (HMAC do tenant calculado pela aplicação) e audita no tenant. Rejeitar: anula a cifra.
CREATE FUNCTION app_private.auth_review_decide(p_reviewer UUID, p_claim UUID, p_decision TEXT, p_justification TEXT, p_evidence UUID[],
                                               p_adv_hmac TEXT, p_adv_key TEXT, p_adv_hint TEXT, p_display_name TEXT) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c oab_claims%ROWTYPE; v_after TEXT;
BEGIN
  PERFORM app_private.auth_assert_reviewer(p_reviewer);
  SELECT * INTO c FROM oab_claims WHERE id = p_claim FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLAIM_NOT_FOUND' USING ERRCODE = 'P0001'; END IF;
  IF c.status <> 'PENDING_IDENTITY_VERIFICATION' THEN RAISE EXCEPTION 'CLAIM_NOT_PENDING' USING ERRCODE = 'P0001'; END IF;
  IF p_decision = 'APROVAR' THEN
    v_after := 'VERIFIED';
    UPDATE oab_claims SET status = 'VERIFIED', decided_at = now() WHERE id = c.id;
    UPDATE memberships SET profile_id = (SELECT id FROM access_profiles WHERE tenant_id = c.tenant_id AND code = 'solo_lawyer') WHERE user_id = c.user_id AND tenant_id = c.tenant_id;
    INSERT INTO monitored_advocates (tenant_id, uf, identity_hmac, key_id, canon_version, oab_hint, created_by)
    VALUES (c.tenant_id, c.uf, p_adv_hmac, p_adv_key, 1, p_adv_hint, c.user_id) ON CONFLICT DO NOTHING;
    IF p_display_name IS NOT NULL THEN UPDATE users SET display_name = p_display_name, updated_at = now() WHERE id = c.user_id; END IF;
  ELSE
    v_after := 'REJECTED';
    UPDATE oab_claims SET status = 'REJECTED', decided_at = now(), oab_ciphertext = NULL WHERE id = c.id;
  END IF;
  INSERT INTO oab_verification_events (claim_id, actor_identity_id, action, evidence_ids, justification, before_status, after_status)
  VALUES (c.id, p_reviewer, CASE WHEN p_decision = 'APROVAR' THEN 'APPROVED' ELSE 'REJECTED' END, p_evidence, p_justification, c.status, v_after);
  INSERT INTO audit_events (tenant_id, actor_user_id, action, entity, entity_id, result, origin, metadata)
  VALUES (c.tenant_id, NULL, CASE WHEN p_decision = 'APROVAR' THEN 'oab.verification_approved' ELSE 'oab.verification_rejected' END, 'oab_claim', c.id::text, 'SUCCESS', 'human_review',
          jsonb_build_object('evidenceCount', COALESCE(array_length(p_evidence, 1), 0), 'uf', c.uf));
  RETURN v_after;
END;
$$;

DO $$
DECLARE f RECORD;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'app_private' AND starts_with(p.proname, 'auth_') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO juridico_app', f.sig);
  END LOOP;
END $$;
`;
