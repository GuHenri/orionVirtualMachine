--
-- PostgreSQL database dump
--


-- Dumped from database version 16.15
-- Dumped by pg_dump version 17.6

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: app_private; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA app_private;


--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;


--
-- Name: EXTENSION pgcrypto; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';


--
-- Name: vector; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;


--
-- Name: EXTENSION vector; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION vector IS 'STUB DE TESTE: pgvector indisponivel no Postgres embutido';


--
-- Name: auth_active_claim_cipher(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_active_claim_cipher(p_identity uuid) RETURNS TABLE(uf text, key_id text, oab_ciphertext text, claim_status text)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT c.uf::text, c.key_id, c.oab_ciphertext, c.status
  FROM oab_claims c JOIN identities i ON i.id = c.identity_id
  WHERE c.identity_id = p_identity AND c.status IN ('PENDING_IDENTITY_VERIFICATION', 'VERIFIED') AND c.oab_ciphertext IS NOT NULL AND i.email_verified_at IS NOT NULL;
$$;


--
-- Name: auth_assert_reviewer(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_assert_reviewer(p_identity uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT app_private.auth_is_reviewer(p_identity) THEN RAISE EXCEPTION 'NOT_REVIEWER' USING ERRCODE = '42501'; END IF;
END;
$$;


--
-- Name: auth_claim_of_identity(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_claim_of_identity(p_identity uuid) RETURNS TABLE(claim_id uuid, uf text, oab_hint text, status text, reference_name text, name_source text, declared_version text, declared_at timestamp with time zone, created_at timestamp with time zone)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT c.id, c.uf::text, c.oab_hint, c.status, c.reference_name, c.name_source, d.text_version, d.declared_at, c.created_at
  FROM oab_claims c LEFT JOIN oab_declarations d ON d.claim_id = c.id
  WHERE c.identity_id = p_identity ORDER BY c.created_at DESC LIMIT 1;
$$;


--
-- Name: auth_create_identity(text, text, boolean, boolean); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_create_identity(p_email text, p_hash text, p_onboarding boolean, p_verified boolean) RETURNS uuid
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  INSERT INTO identities (email_normalized, password_hash, onboarding_required, email_verified_at)
  VALUES (lower(p_email), p_hash, p_onboarding, CASE WHEN p_verified THEN now() END)
  ON CONFLICT (email_normalized) DO NOTHING RETURNING id;
$$;


--
-- Name: auth_draft_create(text, text, text, text, text, text, text, text, text, text, timestamp with time zone); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_draft_create(p_hash text, p_email text, p_pw text, p_uf text, p_hmac text, p_key text, p_hint text, p_cipher text, p_name text, p_source text, p_expires timestamp with time zone) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  DELETE FROM signup_drafts WHERE expires_at < now();
  INSERT INTO signup_drafts (token_hash, email_normalized, password_hash, uf, global_hmac, key_id, oab_hint, oab_ciphertext, reference_name, name_source, expires_at)
  VALUES (p_hash, lower(p_email), p_pw, p_uf, p_hmac, p_key, p_hint, p_cipher, p_name, p_source, p_expires);
END;
$$;


--
-- Name: auth_draft_delete(text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_draft_delete(p_hash text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$ DELETE FROM signup_drafts WHERE token_hash = p_hash; $$;


--
-- Name: auth_email_verify(text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_email_verify(p_hash text) RETURNS TABLE(o_outcome text, o_identity_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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


--
-- Name: auth_find_identity(text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_find_identity(p_email text) RETURNS TABLE(id uuid, password_hash text, status text, locked_until timestamp with time zone, onboarding_required boolean, email_verified_at timestamp with time zone)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT i.id, i.password_hash, i.status, i.locked_until, i.onboarding_required, i.email_verified_at FROM identities i WHERE i.email_normalized = lower(p_email);
$$;


--
-- Name: auth_identity_email(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_identity_email(p_identity uuid) RETURNS text
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$ SELECT email_normalized FROM identities WHERE id = p_identity; $$;


--
-- Name: auth_identity_of_user(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_identity_of_user(p_user uuid) RETURNS uuid
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$ SELECT identity_id FROM users WHERE id = p_user; $$;


--
-- Name: auth_is_reviewer(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_is_reviewer(p_identity uuid) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$ SELECT EXISTS (SELECT 1 FROM platform_reviewers WHERE identity_id = p_identity AND active); $$;


--
-- Name: auth_is_verified(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_is_verified(p_identity uuid) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$ SELECT COALESCE((SELECT email_verified_at IS NOT NULL FROM identities WHERE id = p_identity), false); $$;


--
-- Name: auth_legacy_users(text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_legacy_users(p_email text) RETURNS TABLE(user_id uuid, tenant_id uuid, password_hash text)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT u.id, u.tenant_id, u.password_hash FROM users u JOIN tenants t ON t.id = u.tenant_id
  WHERE lower(u.email) = lower(p_email) AND u.identity_id IS NULL AND u.status = 'ACTIVE' AND t.status = 'ACTIVE';
$$;


--
-- Name: auth_link_legacy(uuid, uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_link_legacy(p_identity uuid, p_user uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_rows INT;
BEGIN
  UPDATE users SET identity_id = p_identity, password_hash = '!', updated_at = now()
  WHERE id = p_user AND identity_id IS NULL AND lower(email) = (SELECT email_normalized FROM identities WHERE id = p_identity);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END;
$$;


--
-- Name: auth_login_failed(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_login_failed(p_identity uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  UPDATE identities SET failed_attempts = failed_attempts + 1,
    locked_until = CASE WHEN failed_attempts + 1 >= 5 THEN now() + make_interval(mins => LEAST(30, (2 ^ LEAST(failed_attempts + 1 - 5, 5))::int)) ELSE locked_until END
  WHERE id = p_identity;
$$;


--
-- Name: auth_login_ok(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_login_ok(p_identity uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  UPDATE identities SET failed_attempts = 0, locked_until = NULL WHERE id = p_identity;
$$;


--
-- Name: auth_password_reset(text, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_password_reset(p_hash text, p_new_hash text) RETURNS TABLE(o_outcome text, o_identity_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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


--
-- Name: auth_register(text, text, text, text, text[]); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_register(p_hash text, p_decl_version text, p_decl_sha text, p_slug text, p_solo_caps text[]) RETURNS TABLE(o_identity_id uuid, o_user_id uuid, o_tenant_id uuid, o_email text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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


--
-- Name: auth_reset_target(text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_reset_target(p_email text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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


--
-- Name: auth_review_add_evidence(uuid, uuid, text, jsonb, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_review_add_evidence(p_reviewer uuid, p_claim uuid, p_kind text, p_payload jsonb, p_sha text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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


--
-- Name: auth_review_decide(uuid, uuid, text, text, uuid[], text, text, text, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_review_decide(p_reviewer uuid, p_claim uuid, p_decision text, p_justification text, p_evidence uuid[], p_adv_hmac text, p_adv_key text, p_adv_hint text, p_display_name text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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


--
-- Name: auth_review_evidence(uuid, uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_review_evidence(p_reviewer uuid, p_claim uuid) RETURNS TABLE(id uuid, kind text, recorded_by uuid, recorded_at timestamp with time zone, payload jsonb, content_sha256 text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM app_private.auth_assert_reviewer(p_reviewer);
  RETURN QUERY SELECT e.id, e.kind, e.recorded_by, e.recorded_at, e.payload, e.content_sha256 FROM oab_verification_evidence e WHERE e.claim_id = p_claim ORDER BY e.recorded_at;
END;
$$;


--
-- Name: auth_review_get(uuid, uuid, boolean); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_review_get(p_reviewer uuid, p_claim uuid, p_lock boolean) RETURNS TABLE(claim_id uuid, identity_id uuid, tenant_id uuid, user_id uuid, uf text, key_id text, global_hmac text, oab_hint text, oab_ciphertext text, reference_name text, name_source text, status text, email_verified boolean, declared_version text, declared_at timestamp with time zone, conflicts integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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


--
-- Name: auth_review_list(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_review_list(p_reviewer uuid) RETURNS TABLE(claim_id uuid, uf text, oab_hint text, reference_name text, name_source text, created_at timestamp with time zone, email_verified boolean, evidence_count bigint, duplicates integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM app_private.auth_assert_reviewer(p_reviewer);
  RETURN QUERY SELECT c.id, c.uf::text, c.oab_hint, c.reference_name, c.name_source, c.created_at, (i.email_verified_at IS NOT NULL),
    (SELECT count(*) FROM oab_verification_evidence e WHERE e.claim_id = c.id),
    (SELECT count(*)::int FROM oab_claims o WHERE o.uf = c.uf AND o.global_hmac = c.global_hmac AND o.id <> c.id AND o.status IN ('PENDING_IDENTITY_VERIFICATION', 'VERIFIED'))
  FROM oab_claims c JOIN identities i ON i.id = c.identity_id WHERE c.status = 'PENDING_IDENTITY_VERIFICATION' ORDER BY c.created_at LIMIT 100;
END;
$$;


--
-- Name: auth_session_active(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_session_active(p_jti uuid) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth_sessions s LEFT JOIN identities i ON i.id = s.identity_id
    WHERE s.jti = p_jti AND s.revoked_at IS NULL AND s.expires_at > now() AND (s.identity_id IS NULL OR i.status = 'ACTIVE')
  );
$$;


--
-- Name: auth_session_create(uuid, uuid, text, uuid, uuid, timestamp with time zone); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_session_create(p_jti uuid, p_identity uuid, p_scope text, p_user uuid, p_tenant uuid, p_expires timestamp with time zone) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  INSERT INTO auth_sessions (jti, identity_id, scope, user_id, tenant_id, expires_at) VALUES (p_jti, p_identity, p_scope, p_user, p_tenant, p_expires);
$$;


--
-- Name: auth_session_revoke(uuid, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_session_revoke(p_jti uuid, p_reason text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  UPDATE auth_sessions SET revoked_at = now(), revoked_reason = p_reason WHERE jti = p_jti AND revoked_at IS NULL;
$$;


--
-- Name: auth_sessions_revoke_all(uuid, uuid, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_sessions_revoke_all(p_identity uuid, p_except uuid, p_reason text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  UPDATE auth_sessions SET revoked_at = now(), revoked_reason = p_reason WHERE identity_id = p_identity AND revoked_at IS NULL AND jti IS DISTINCT FROM p_except;
$$;


--
-- Name: auth_state_of_identity(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_state_of_identity(p_identity uuid) RETURNS text
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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


--
-- Name: auth_state_of_user(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_state_of_user(p_user uuid) RETURNS text
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT COALESCE((SELECT app_private.auth_state_of_identity(u.identity_id) FROM users u WHERE u.id = p_user AND u.identity_id IS NOT NULL), 'ACTIVE');
$$;


--
-- Name: auth_token_issue(uuid, text, text, timestamp with time zone); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_token_issue(p_identity uuid, p_purpose text, p_hash text, p_expires timestamp with time zone) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  UPDATE auth_tokens SET consumed_at = now() WHERE identity_id = p_identity AND purpose = p_purpose AND consumed_at IS NULL;
  INSERT INTO auth_tokens (identity_id, purpose, token_hash, expires_at) VALUES (p_identity, p_purpose, p_hash, p_expires);
END;
$$;


--
-- Name: auth_verified_claim_cipher(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_verified_claim_cipher(p_identity uuid) RETURNS TABLE(uf text, key_id text, oab_ciphertext text)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT c.uf::text, c.key_id, c.oab_ciphertext FROM oab_claims c WHERE c.identity_id = p_identity AND c.status = 'VERIFIED' AND c.oab_ciphertext IS NOT NULL;
$$;


--
-- Name: auth_workspaces(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.auth_workspaces(p_identity uuid) RETURNS TABLE(membership_id uuid, user_id uuid, tenant_id uuid, tenant_name text, profile_code text, display_name text)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT m.id, u.id, u.tenant_id, t.name, p.code, u.display_name
  FROM users u JOIN tenants t ON t.id = u.tenant_id
  JOIN memberships m ON m.user_id = u.id AND m.tenant_id = u.tenant_id
  JOIN access_profiles p ON p.id = m.profile_id
  WHERE u.identity_id = p_identity AND u.status = 'ACTIVE' AND t.status = 'ACTIVE'
  ORDER BY t.name, m.id;
$$;


--
-- Name: authx_activate_declared(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.authx_activate_declared(p_identity uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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


--
-- Name: authx_declared_caps(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.authx_declared_caps() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    AS $$ SELECT ARRAY['client:read', 'deadline:create']::text[]; $$;


--
-- Name: authx_demote(uuid, uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.authx_demote(p_tenant uuid, p_user uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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


--
-- Name: claim_collection_item(text, integer); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.claim_collection_item(p_worker text, p_lease_seconds integer) RETURNS TABLE(out_item_id uuid, out_run_id uuid, out_tenant_id uuid, out_process_number text, out_attempts integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_id UUID;
  v_run UUID;
BEGIN
  SELECT i.id, i.run_id INTO v_id, v_run
  FROM collection_items i
  JOIN collection_runs r ON r.id = i.run_id
  WHERE r.discovery_done = true
    AND (r.status = 'RUNNING' OR (r.status = 'PAUSED' AND r.next_attempt_at IS NOT NULL AND r.next_attempt_at <= now()))
    AND (
      (i.status IN ('PENDING', 'INCOMPLETE') AND i.next_attempt_at IS NOT NULL AND i.next_attempt_at <= now())
      OR (i.status = 'RUNNING' AND i.locked_until IS NOT NULL AND i.locked_until < now())
    )
  ORDER BY i.next_attempt_at, i.created_at
  FOR UPDATE OF i SKIP LOCKED
  LIMIT 1;
  IF v_id IS NULL THEN
    RETURN;
  END IF;
  UPDATE collection_runs SET status = 'RUNNING', next_attempt_at = NULL, pause_reason = NULL, updated_at = now()
  WHERE id = v_run AND status = 'PAUSED';
  RETURN QUERY
  UPDATE collection_items u
  SET status = 'RUNNING', attempts = u.attempts + 1, locked_by = p_worker,
      locked_until = now() + make_interval(secs => p_lease_seconds), started_at = now(), updated_at = now()
  WHERE u.id = v_id
  RETURNING u.id, u.run_id, u.tenant_id, u.process_number, u.attempts;
END;
$$;


--
-- Name: claim_collection_run(text, integer); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.claim_collection_run(p_worker text, p_lease_seconds integer) RETURNS TABLE(out_run_id uuid, out_tenant_id uuid, out_mode text, out_query jsonb, out_discovery_state jsonb)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  RETURN QUERY
  WITH picked AS (
    SELECT r.id FROM collection_runs r
    WHERE r.discovery_done = false
      AND (
        r.status = 'QUEUED'
        OR (r.status = 'RUNNING' AND r.locked_until IS NOT NULL AND r.locked_until < now())
        OR (r.status = 'PAUSED' AND r.next_attempt_at IS NOT NULL AND r.next_attempt_at <= now())
      )
    ORDER BY r.created_at
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  UPDATE collection_runs u
  SET status = 'RUNNING', locked_by = p_worker, locked_until = now() + make_interval(secs => p_lease_seconds),
      next_attempt_at = NULL, pause_reason = NULL, started_at = COALESCE(u.started_at, now()), updated_at = now()
  FROM picked
  WHERE u.id = picked.id
  RETURNING u.id, u.tenant_id, u.mode, u.query, u.discovery_state;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: outbox_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.outbox_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    event_type text NOT NULL,
    payload jsonb NOT NULL,
    status text DEFAULT 'PENDING'::text NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    locked_by text,
    locked_until timestamp with time zone,
    last_error text,
    correlation_id text,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT outbox_events_status_check CHECK ((status = ANY (ARRAY['PENDING'::text, 'PROCESSING'::text, 'PUBLISHED'::text, 'FAILED_PERMANENT'::text])))
);

ALTER TABLE ONLY public.outbox_events FORCE ROW LEVEL SECURITY;


--
-- Name: claim_outbox(text, integer, integer); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.claim_outbox(p_worker text, p_limit integer, p_lease_seconds integer) RETURNS SETOF public.outbox_events
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  RETURN QUERY
  WITH picked AS (
    SELECT id
    FROM outbox_events
    WHERE attempt_count < 8
      AND (
        (status = 'PENDING' AND (locked_until IS NULL OR locked_until < now()))
        OR (status = 'PROCESSING' AND locked_until IS NOT NULL AND locked_until < now())
      )
    ORDER BY created_at
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  )
  UPDATE outbox_events o
  SET status = 'PROCESSING',
      locked_by = p_worker,
      locked_until = now() + make_interval(secs => p_lease_seconds),
      attempt_count = o.attempt_count + 1
  FROM picked
  WHERE o.id = picked.id
  RETURNING o.*;
END;
$$;


--
-- Name: collection_item_context(uuid, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.collection_item_context(p_item_id uuid, p_worker text) RETURNS TABLE(out_quality text, out_movement_count integer, out_source_updated_at text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_item collection_items%ROWTYPE;
BEGIN
  SELECT * INTO v_item FROM collection_items WHERE id = p_item_id;
  IF NOT FOUND OR v_item.locked_by IS DISTINCT FROM p_worker OR v_item.status <> 'RUNNING' THEN
    RAISE EXCEPTION 'collection_item_not_owned' USING ERRCODE = 'P0001';
  END IF;
  RETURN QUERY
  SELECT t.datajud_quality, t.movement_count, t.source_updated_at
  FROM tracked_processes t WHERE t.tenant_id = v_item.tenant_id AND t.process_number = v_item.process_number;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'NONE'::text, 0, NULL::text;
  END IF;
END;
$$;


--
-- Name: complete_outbox(uuid, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.complete_outbox(p_id uuid, p_worker text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  UPDATE outbox_events
  SET status = 'PUBLISHED',
      published_at = now(),
      locked_by = NULL,
      locked_until = NULL,
      last_error = NULL
  WHERE id = p_id
    AND (locked_by = p_worker OR status = 'PUBLISHED');
END;
$$;


--
-- Name: deadline_expectations_guard(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.deadline_expectations_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.deadline_id IS DISTINCT FROM OLD.deadline_id OR NEW.process_number IS DISTINCT FROM OLD.process_number
     OR NEW.condition_kind IS DISTINCT FROM OLD.condition_kind OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'identidade da expectativa é imutável' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status IN ('EVENT_CONFIRMED', 'EXPIRED', 'DISMISSED') THEN
    RAISE EXCEPTION 'expectativa % é final', OLD.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'WAITING_EVENT' AND NEW.status IN ('EVENT_PROPOSED', 'EXPIRED', 'DISMISSED'))
    OR (OLD.status = 'EVENT_PROPOSED' AND NEW.status IN ('EVENT_CONFIRMED', 'WAITING_EVENT', 'EXPIRED', 'DISMISSED'))) THEN
    RAISE EXCEPTION 'transição de expectativa % -> % não permitida', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- Condição e marco são eventos distintos: nunca mudam na mesma operação e comprovar a condição não mexe no marco.
  IF NEW.condition_status IS DISTINCT FROM OLD.condition_status AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'condição e marco são eventos distintos: atualize em operações separadas' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.condition_status = 'CONFIRMED_BY_HUMAN' AND (NEW.condition_status <> OLD.condition_status OR NEW.condition_date IS DISTINCT FROM OLD.condition_date) THEN
    RAISE EXCEPTION 'condição confirmada é final' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


--
-- Name: deadline_revisions_append_only(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.deadline_revisions_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'process_deadline_revisions é append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;


--
-- Name: fail_collection_run(uuid, text, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.fail_collection_run(p_run_id uuid, p_worker text, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_tenant UUID;
BEGIN
  UPDATE collection_runs
  SET status = 'FAILED', pause_reason = left(p_reason, 100), finished_at = now(),
      locked_by = NULL, locked_until = NULL, next_attempt_at = NULL, query = '{}'::jsonb, updated_at = now()
  WHERE id = p_run_id AND locked_by = p_worker AND status = 'RUNNING'
  RETURNING tenant_id INTO v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'collection_run_not_owned' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO audit_events (tenant_id, actor_user_id, action, entity, entity_id, result, origin, metadata)
  VALUES (v_tenant, NULL, 'collection.run.failed', 'collection_run', p_run_id::text, 'FAILURE', 'worker',
          jsonb_build_object('reason', left(p_reason, 100)));
END;
$$;


--
-- Name: fail_outbox(uuid, text, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.fail_outbox(p_id uuid, p_worker text, p_error text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_attempts INT;
  v_backoff INT;
BEGIN
  SELECT attempt_count INTO v_attempts FROM outbox_events WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_backoff := LEAST(60, (2 ^ LEAST(COALESCE(v_attempts, 1), 5))::int);
  UPDATE outbox_events
  SET status = CASE WHEN attempt_count >= 8 THEN 'FAILED_PERMANENT' ELSE 'PENDING' END,
      locked_by = NULL,
      locked_until = CASE
        WHEN attempt_count >= 8 THEN NULL
        ELSE now() + make_interval(secs => v_backoff)
      END,
      last_error = left(p_error, 200)
  WHERE id = p_id AND locked_by = p_worker AND status = 'PROCESSING';
END;
$$;


--
-- Name: find_login(text, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.find_login(p_email text, p_slug text) RETURNS TABLE(user_id uuid, tenant_id uuid, password_hash text, profile_id uuid, profile_code text, display_name text, tenant_slug text)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT u.id, u.tenant_id, u.password_hash, m.profile_id, p.code, u.display_name, t.slug
  FROM users u
  JOIN tenants t ON t.id = u.tenant_id
  JOIN memberships m ON m.user_id = u.id AND m.tenant_id = u.tenant_id
  JOIN access_profiles p ON p.id = m.profile_id
  WHERE lower(u.email) = lower(p_email)
    AND t.slug = p_slug
    AND u.status = 'ACTIVE'
    AND t.status = 'ACTIVE';
$$;


--
-- Name: finish_collection_run_if_done(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.finish_collection_run_if_done(p_run_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_run collection_runs%ROWTYPE;
  v_gaps BOOLEAN;
  v_counts JSONB;
BEGIN
  SELECT * INTO v_run FROM collection_runs WHERE id = p_run_id FOR UPDATE;
  IF NOT FOUND OR v_run.status NOT IN ('RUNNING', 'PAUSED') OR v_run.discovery_done = false THEN
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM collection_items i
    WHERE i.run_id = p_run_id
      AND (i.status IN ('PENDING', 'RUNNING') OR (i.status = 'INCOMPLETE' AND i.next_attempt_at IS NOT NULL))
  ) THEN
    RETURN;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM collection_items i WHERE i.run_id = p_run_id AND i.status IN ('INCOMPLETE', 'FAILED_PERMANENT')
  ) INTO v_gaps;
  SELECT COALESCE(jsonb_object_agg(s.status, s.n), '{}'::jsonb) INTO v_counts
  FROM (SELECT i.status, count(*) AS n FROM collection_items i WHERE i.run_id = p_run_id GROUP BY i.status) s;
  UPDATE collection_runs
  SET status = CASE WHEN v_gaps THEN 'COMPLETED_WITH_GAPS' ELSE 'COMPLETED' END,
      finished_at = now(), locked_by = NULL, locked_until = NULL, next_attempt_at = NULL, pause_reason = NULL,
      query = '{}'::jsonb, updated_at = now()
  WHERE id = p_run_id;
  INSERT INTO audit_events (tenant_id, actor_user_id, action, entity, entity_id, result, origin, metadata)
  VALUES (v_run.tenant_id, NULL, 'collection.run.finished', 'collection_run', p_run_id::text, 'SUCCESS', 'worker',
          jsonb_build_object('mode', v_run.mode, 'origin', v_run.origin, 'itemCounts', v_counts));
END;
$$;


--
-- Name: guard_users_identity(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.guard_users_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: monitored_advocates_guard(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.monitored_advocates_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.uf IS DISTINCT FROM OLD.uf OR NEW.oab_hint IS DISTINCT FROM OLD.oab_hint
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.origin IS DISTINCT FROM OLD.origin THEN
    RAISE EXCEPTION 'identidade do advogado monitorado é imutável' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status = 'INACTIVE' THEN
    RAISE EXCEPTION 'advogado desativado é final; cadastre novamente' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: oab_events_append_only(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.oab_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'OAB_EVENTS_APPEND_ONLY' USING ERRCODE = '42501';
END;
$$;


--
-- Name: pause_collection_run(uuid, text, text, integer); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.pause_collection_run(p_run_id uuid, p_worker text, p_reason text, p_resume_after_seconds integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  UPDATE collection_runs
  SET status = 'PAUSED', pause_reason = left(p_reason, 100),
      next_attempt_at = CASE WHEN p_resume_after_seconds IS NULL THEN NULL ELSE now() + make_interval(secs => p_resume_after_seconds) END,
      locked_by = NULL, locked_until = NULL, updated_at = now()
  WHERE id = p_run_id AND locked_by = p_worker AND status = 'RUNNING';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'collection_run_not_owned' USING ERRCODE = 'P0001';
  END IF;
END;
$$;


--
-- Name: process_deadlines_guard(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.process_deadlines_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.publication_ref IS DISTINCT FROM OLD.publication_ref
     OR NEW.process_number IS DISTINCT FROM OLD.process_number OR NEW.rule_id IS DISTINCT FROM OLD.rule_id
     OR NEW.origin IS DISTINCT FROM OLD.origin OR NEW.text_sha256 IS DISTINCT FROM OLD.text_sha256
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'identidade do prazo é imutável' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status IN ('DISMISSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'prazo % é final e não pode ser alterado', OLD.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'SUGGESTED' AND NEW.status IN ('PENDING_REVIEW', 'CONFIRMED', 'CORRECTED', 'DISMISSED', 'CANCELLED'))
    OR (OLD.status = 'PENDING_REVIEW' AND NEW.status IN ('CONFIRMED', 'CORRECTED', 'DISMISSED', 'CANCELLED'))
    OR (OLD.status = 'CONFIRMED' AND NEW.status IN ('CORRECTED', 'CANCELLED'))
    OR (OLD.status = 'CORRECTED' AND NEW.status IN ('CANCELLED'))) THEN
    RAISE EXCEPTION 'transição de prazo % -> % não permitida', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status IN ('CONFIRMED', 'CORRECTED') AND NEW.status = OLD.status THEN
    -- Sem mudança de estado, a decisão humana não muda. Re-correção humana exige nova decisão (decided_at novo).
    IF OLD.status = 'CONFIRMED' OR NEW.decided_at IS NOT DISTINCT FROM OLD.decided_at THEN
      IF NEW.due_date IS DISTINCT FROM OLD.due_date OR NEW.due_date_source IS DISTINCT FROM OLD.due_date_source
         OR NEW.decided_by IS DISTINCT FROM OLD.decided_by OR NEW.decided_at IS DISTINCT FROM OLD.decided_at
         OR NEW.decision_basis IS DISTINCT FROM OLD.decision_basis THEN
        RAISE EXCEPTION 'decisão humana do prazo não pode ser alterada silenciosamente' USING ERRCODE = 'integrity_constraint_violation';
      END IF;
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


--
-- Name: process_representations_guard(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.process_representations_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.process_number IS DISTINCT FROM OLD.process_number OR NEW.advocate_id IS DISTINCT FROM OLD.advocate_id
     OR NEW.pole IS DISTINCT FROM OLD.pole OR NEW.declared_by IS DISTINCT FROM OLD.declared_by OR NEW.declared_at IS DISTINCT FROM OLD.declared_at
     OR NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id OR NEW.origin IS DISTINCT FROM OLD.origin OR NEW.proves_habilitation IS DISTINCT FROM OLD.proves_habilitation THEN
    RAISE EXCEPTION 'declaração de vínculo é imutável; corrija criando uma nova' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'vínculo encerrado é final' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: purge_collection_data(uuid, timestamp with time zone, timestamp with time zone, timestamp with time zone); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.purge_collection_data(p_tenant_id uuid, p_runs_before timestamp with time zone, p_query_before timestamp with time zone, p_snapshots_before timestamp with time zone) RETURNS TABLE(out_queries_cleared integer, out_items_deleted integer, out_runs_deleted integer, out_tracked_deleted integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_q INT; v_i INT; v_r INT; v_t INT;
BEGIN
  IF p_tenant_id IS NULL OR p_runs_before IS NULL OR p_query_before IS NULL OR p_snapshots_before IS NULL THEN
    RAISE EXCEPTION 'collection_purge_requires_explicit_parameters' USING ERRCODE = 'P0001';
  END IF;
  -- Execucao em andamento (QUEUED/RUNNING/PAUSED) nunca e apagada nem tem a consulta esvaziada.
  -- updated_at NAO e alterado: ele serve de referencia de idade para a exclusao logo abaixo.
  UPDATE collection_runs SET query = '{}'::jsonb
  WHERE tenant_id = p_tenant_id AND status IN ('COMPLETED', 'COMPLETED_WITH_GAPS', 'FAILED', 'CANCELLED')
    AND COALESCE(finished_at, updated_at) < p_query_before AND query <> '{}'::jsonb;
  GET DIAGNOSTICS v_q = ROW_COUNT;
  DELETE FROM collection_items i USING collection_runs r
  WHERE i.run_id = r.id AND r.tenant_id = p_tenant_id AND r.status IN ('COMPLETED', 'COMPLETED_WITH_GAPS', 'FAILED', 'CANCELLED')
    AND COALESCE(r.finished_at, r.updated_at) < p_runs_before;
  GET DIAGNOSTICS v_i = ROW_COUNT;
  DELETE FROM collection_runs
  WHERE tenant_id = p_tenant_id AND status IN ('COMPLETED', 'COMPLETED_WITH_GAPS', 'FAILED', 'CANCELLED')
    AND COALESCE(finished_at, updated_at) < p_runs_before;
  GET DIAGNOSTICS v_r = ROW_COUNT;
  -- Processo que o DJEN deixou de listar para o tenant (last_seen_at antigo) perde o ultimo resultado guardado.
  DELETE FROM tracked_processes WHERE tenant_id = p_tenant_id AND last_seen_at < p_snapshots_before;
  GET DIAGNOSTICS v_t = ROW_COUNT;
  INSERT INTO audit_events (tenant_id, actor_user_id, action, entity, entity_id, result, origin, metadata)
  VALUES (p_tenant_id, NULL, 'collection.data.purged', 'collection_data', NULL, 'SUCCESS', 'ops',
          jsonb_build_object('queriesCleared', v_q, 'itemsDeleted', v_i, 'runsDeleted', v_r, 'trackedDeleted', v_t,
                             'runsBefore', p_runs_before, 'queryBefore', p_query_before, 'snapshotsBefore', p_snapshots_before));
  RETURN QUERY SELECT v_q, v_i, v_r, v_t;
END;
$$;


--
-- Name: record_collection_discovery(uuid, text, jsonb, jsonb, boolean, integer, integer); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.record_collection_discovery(p_run_id uuid, p_worker text, p_processes jsonb, p_state jsonb, p_done boolean, p_refresh_hours integer, p_lease_seconds integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_run collection_runs%ROWTYPE;
BEGIN
  SELECT * INTO v_run FROM collection_runs WHERE id = p_run_id FOR UPDATE;
  IF NOT FOUND OR v_run.locked_by IS DISTINCT FROM p_worker OR v_run.status <> 'RUNNING' THEN
    RAISE EXCEPTION 'collection_run_not_owned' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO tracked_processes (tenant_id, process_number, last_publication_at)
  SELECT v_run.tenant_id, d.numero, d.publicacao
  FROM (
    SELECT e->>'numero' AS numero, max(NULLIF(e->>'ultimaPublicacao', '')::date) AS publicacao
    FROM jsonb_array_elements(p_processes) e
    WHERE COALESCE((e->>'invalido')::boolean, false) = false
    GROUP BY e->>'numero'
  ) d
  ON CONFLICT (tenant_id, process_number) DO UPDATE
    SET last_seen_at = now(),
        last_publication_at = GREATEST(tracked_processes.last_publication_at, EXCLUDED.last_publication_at),
        updated_at = now();

  INSERT INTO collection_items (tenant_id, run_id, process_number)
  SELECT v_run.tenant_id, p_run_id, t.process_number
  FROM tracked_processes t
  WHERE t.tenant_id = v_run.tenant_id
    AND t.process_number IN (SELECT e->>'numero' FROM jsonb_array_elements(p_processes) e
                             WHERE COALESCE((e->>'invalido')::boolean, false) = false)
    AND (
      v_run.mode = 'FULL'
      OR t.datajud_quality IN ('NONE', 'PARTIAL')
      OR t.collected_at IS NULL
      OR t.collected_at < now() - make_interval(hours => p_refresh_hours)
      OR (t.last_publication_at IS NOT NULL AND t.last_publication_at > t.collected_at::date)
    )
  ON CONFLICT (run_id, process_number) DO NOTHING;

  INSERT INTO collection_items (tenant_id, run_id, process_number, status, next_attempt_at, finished_at, last_reason)
  SELECT DISTINCT v_run.tenant_id, p_run_id, regexp_replace(e->>'numero', '[^0-9]', '', 'g'),
         'SKIPPED_INVALID_NUMBER', NULL::timestamptz, now(), 'INVALID_NUMBER'
  FROM jsonb_array_elements(p_processes) e
  WHERE COALESCE((e->>'invalido')::boolean, false) = true
    AND regexp_replace(e->>'numero', '[^0-9]', '', 'g') ~ '^[0-9]{1,25}$'
  ON CONFLICT (run_id, process_number) DO NOTHING;

  UPDATE collection_runs
  SET discovery_state = p_state,
      discovery_done = p_done,
      locked_by = CASE WHEN p_done THEN NULL ELSE locked_by END,
      locked_until = CASE WHEN p_done THEN NULL ELSE now() + make_interval(secs => p_lease_seconds) END,
      updated_at = now()
  WHERE id = p_run_id;

  IF p_done THEN
    PERFORM app_private.finish_collection_run_if_done(p_run_id);
  END IF;
END;
$_$;


--
-- Name: record_collection_outcome(uuid, text, text, integer, text, text, integer, integer, text, text, jsonb, text, integer); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.record_collection_outcome(p_item_id uuid, p_worker text, p_status text, p_retry_delay_ms integer, p_reason text, p_failure_code text, p_http_status integer, p_duration_ms integer, p_decision text, p_anomaly text, p_candidate jsonb, p_pause text, p_pause_seconds integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_item collection_items%ROWTYPE;
  v_prev TEXT;
  v_effective TEXT := p_decision;
  v_anomaly TEXT := p_anomaly;
BEGIN
  SELECT * INTO v_item FROM collection_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND OR v_item.locked_by IS DISTINCT FROM p_worker OR v_item.status <> 'RUNNING' THEN
    RAISE EXCEPTION 'collection_item_not_owned' USING ERRCODE = 'P0001';
  END IF;
  IF p_status NOT IN ('CONCLUSIVE_DATA', 'CONCLUSIVE_NOT_FOUND', 'INCOMPLETE', 'FAILED_PERMANENT', 'SKIPPED_SIGILO') THEN
    RAISE EXCEPTION 'collection_invalid_status' USING ERRCODE = 'P0001';
  END IF;
  IF p_decision NOT IN ('REPLACE', 'TOUCH', 'KEEP') THEN
    RAISE EXCEPTION 'collection_invalid_decision' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO tracked_processes (tenant_id, process_number)
  VALUES (v_item.tenant_id, v_item.process_number)
  ON CONFLICT (tenant_id, process_number) DO NOTHING;
  SELECT datajud_quality INTO v_prev FROM tracked_processes
  WHERE tenant_id = v_item.tenant_id AND process_number = v_item.process_number FOR UPDATE;

  IF v_effective = 'REPLACE' THEN
    IF p_candidate IS NULL AND p_status <> 'CONCLUSIVE_NOT_FOUND' THEN
      v_effective := 'KEEP';
    ELSIF v_prev = 'CONCLUSIVE' AND p_candidate IS NOT NULL AND p_candidate->>'quality' <> 'CONCLUSIVE' THEN
      v_effective := 'KEEP';
    ELSIF v_prev IN ('CONCLUSIVE', 'PARTIAL') AND p_status = 'CONCLUSIVE_NOT_FOUND' THEN
      v_effective := 'KEEP';
    END IF;
    IF v_effective = 'KEEP' THEN
      v_anomaly := COALESCE(v_anomaly, 'DB_GUARD_KEEP');
    END IF;
  END IF;

  IF v_effective = 'REPLACE' AND p_candidate IS NOT NULL THEN
    UPDATE tracked_processes
    SET datajud_quality = p_candidate->>'quality',
        snapshot = p_candidate->'processos',
        movement_count = COALESCE((p_candidate->>'movementCount')::int, 0),
        source_updated_at = p_candidate->>'sourceUpdatedAt',
        source_timestamp = p_candidate->>'sourceTimestamp',
        sigilo_level = (p_candidate->>'sigiloLevel')::int,
        collected_at = now(), origin_run_id = v_item.run_id
    WHERE tenant_id = v_item.tenant_id AND process_number = v_item.process_number;
  ELSIF v_effective = 'REPLACE' THEN
    UPDATE tracked_processes
    SET datajud_quality = 'NOT_FOUND', snapshot = NULL, movement_count = 0, source_updated_at = NULL,
        source_timestamp = NULL, sigilo_level = NULL, collected_at = now(), origin_run_id = v_item.run_id
    WHERE tenant_id = v_item.tenant_id AND process_number = v_item.process_number;
  ELSIF v_effective = 'TOUCH' THEN
    UPDATE tracked_processes SET collected_at = now()
    WHERE tenant_id = v_item.tenant_id AND process_number = v_item.process_number;
  END IF;
  UPDATE tracked_processes
  SET last_item_status = p_status, last_attempt_at = now(), updated_at = now()
  WHERE tenant_id = v_item.tenant_id AND process_number = v_item.process_number;

  UPDATE collection_items
  SET status = p_status,
      next_attempt_at = CASE WHEN p_status = 'INCOMPLETE' AND p_retry_delay_ms IS NOT NULL
                             THEN now() + make_interval(secs => p_retry_delay_ms / 1000.0) ELSE NULL END,
      last_reason = left(p_reason, 100), last_failure_code = left(p_failure_code, 50),
      last_http_status = p_http_status, last_duration_ms = p_duration_ms, anomaly = left(v_anomaly, 50),
      locked_by = NULL, locked_until = NULL,
      finished_at = CASE WHEN p_status = 'INCOMPLETE' AND p_retry_delay_ms IS NOT NULL THEN NULL ELSE now() END,
      updated_at = now()
  WHERE id = p_item_id;

  IF p_pause IN ('TIMER', 'MANUAL') THEN
    UPDATE collection_runs
    SET status = 'PAUSED', pause_reason = left(COALESCE(p_reason, 'PAUSED'), 100),
        next_attempt_at = CASE WHEN p_pause = 'TIMER' THEN now() + make_interval(secs => COALESCE(p_pause_seconds, 0)) ELSE NULL END,
        updated_at = now()
    WHERE id = v_item.run_id AND status = 'RUNNING';
  END IF;

  PERFORM app_private.finish_collection_run_if_done(v_item.run_id);
END;
$$;


--
-- Name: record_outbox_effect(uuid, uuid, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.record_outbox_effect(p_outbox_id uuid, p_tenant_id uuid, p_effect_key text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  INSERT INTO outbox_effects (outbox_id, tenant_id, effect_key)
  VALUES (p_outbox_id, p_tenant_id, left(p_effect_key, 200))
  ON CONFLICT (outbox_id) DO NOTHING;
END;
$$;


--
-- Name: release_collection_item(uuid, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.release_collection_item(p_item_id uuid, p_worker text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  UPDATE collection_items
  SET status = 'PENDING', attempts = GREATEST(attempts - 1, 0), next_attempt_at = now(),
      locked_by = NULL, locked_until = NULL, updated_at = now()
  WHERE id = p_item_id AND locked_by = p_worker AND status = 'RUNNING';
$$;


--
-- Name: release_collection_run(uuid, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.release_collection_run(p_run_id uuid, p_worker text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  UPDATE collection_runs
  SET status = 'QUEUED', locked_by = NULL, locked_until = NULL, updated_at = now()
  WHERE id = p_run_id AND locked_by = p_worker AND status = 'RUNNING' AND discovery_done = false;
$$;


--
-- Name: access_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.access_profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    code text NOT NULL,
    name text NOT NULL
);

ALTER TABLE ONLY public.access_profiles FORCE ROW LEVEL SECURITY;


--
-- Name: audit_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    actor_user_id uuid,
    action text NOT NULL,
    entity text NOT NULL,
    entity_id text,
    result text DEFAULT 'SUCCESS'::text NOT NULL,
    origin text,
    correlation_id text,
    before_state jsonb,
    after_state jsonb,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT audit_events_result_check CHECK ((result = ANY (ARRAY['SUCCESS'::text, 'DENIED'::text, 'FAILURE'::text])))
);

ALTER TABLE ONLY public.audit_events FORCE ROW LEVEL SECURITY;


--
-- Name: auth_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_sessions (
    jti uuid NOT NULL,
    identity_id uuid,
    scope text NOT NULL,
    user_id uuid,
    tenant_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    revoked_reason text,
    CONSTRAINT auth_sessions_check CHECK (((scope = 'TENANT'::text) = ((user_id IS NOT NULL) AND (tenant_id IS NOT NULL)))),
    CONSTRAINT auth_sessions_check1 CHECK (((scope = 'TENANT'::text) OR (identity_id IS NOT NULL))),
    CONSTRAINT auth_sessions_scope_check CHECK ((scope = ANY (ARRAY['TENANT'::text, 'IDENTITY'::text])))
);


--
-- Name: auth_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identity_id uuid NOT NULL,
    purpose text NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT auth_tokens_purpose_check CHECK ((purpose = ANY (ARRAY['EMAIL_VERIFICATION'::text, 'PASSWORD_RESET'::text]))),
    CONSTRAINT auth_tokens_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: collection_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.collection_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    run_id uuid NOT NULL,
    process_number text NOT NULL,
    status text DEFAULT 'PENDING'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now(),
    last_reason text,
    last_failure_code text,
    last_http_status integer,
    last_duration_ms integer,
    anomaly text,
    locked_by text,
    locked_until timestamp with time zone,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT collection_items_process_number_check CHECK ((process_number ~ '^[0-9]{1,25}$'::text)),
    CONSTRAINT collection_items_status_check CHECK ((status = ANY (ARRAY['PENDING'::text, 'RUNNING'::text, 'CONCLUSIVE_DATA'::text, 'CONCLUSIVE_NOT_FOUND'::text, 'INCOMPLETE'::text, 'FAILED_PERMANENT'::text, 'SKIPPED_SIGILO'::text, 'SKIPPED_INVALID_NUMBER'::text])))
);

ALTER TABLE ONLY public.collection_items FORCE ROW LEVEL SECURITY;


--
-- Name: collection_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.collection_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    requested_by uuid,
    origin text NOT NULL,
    mode text NOT NULL,
    status text DEFAULT 'QUEUED'::text NOT NULL,
    query jsonb NOT NULL,
    query_fingerprint text NOT NULL,
    discovery_state jsonb DEFAULT '{}'::jsonb NOT NULL,
    discovery_done boolean DEFAULT false NOT NULL,
    pause_reason text,
    next_attempt_at timestamp with time zone,
    locked_by text,
    locked_until timestamp with time zone,
    correlation_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    CONSTRAINT collection_runs_mode_check CHECK ((mode = ANY (ARRAY['FULL'::text, 'INCREMENTAL'::text]))),
    CONSTRAINT collection_runs_origin_check CHECK ((origin = ANY (ARRAY['HUMAN'::text, 'SYSTEM'::text]))),
    CONSTRAINT collection_runs_status_check CHECK ((status = ANY (ARRAY['QUEUED'::text, 'RUNNING'::text, 'PAUSED'::text, 'COMPLETED'::text, 'COMPLETED_WITH_GAPS'::text, 'FAILED'::text, 'CANCELLED'::text])))
);

ALTER TABLE ONLY public.collection_runs FORCE ROW LEVEL SECURITY;


--
-- Name: deadline_automation_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deadline_automation_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    requested_by uuid NOT NULL,
    uf character(2) NOT NULL,
    status text DEFAULT 'RUNNING'::text NOT NULL,
    stage text DEFAULT 'DISCOVERY'::text NOT NULL,
    processes_found integer DEFAULT 0 NOT NULL,
    processes_done integer DEFAULT 0 NOT NULL,
    publications_read integer DEFAULT 0 NOT NULL,
    deadlines_created integer DEFAULT 0 NOT NULL,
    not_persisted integer DEFAULT 0 NOT NULL,
    sigilo_unverified integer DEFAULT 0 NOT NULL,
    failure_code text,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT deadline_automation_runs_check CHECK (((status = 'RUNNING'::text) = (finished_at IS NULL))),
    CONSTRAINT deadline_automation_runs_deadlines_created_check CHECK ((deadlines_created >= 0)),
    CONSTRAINT deadline_automation_runs_failure_code_check CHECK (((failure_code IS NULL) OR (failure_code ~ '^[A-Z_]{1,40}$'::text))),
    CONSTRAINT deadline_automation_runs_not_persisted_check CHECK ((not_persisted >= 0)),
    CONSTRAINT deadline_automation_runs_processes_done_check CHECK ((processes_done >= 0)),
    CONSTRAINT deadline_automation_runs_processes_found_check CHECK ((processes_found >= 0)),
    CONSTRAINT deadline_automation_runs_publications_read_check CHECK ((publications_read >= 0)),
    CONSTRAINT deadline_automation_runs_sigilo_unverified_check CHECK ((sigilo_unverified >= 0)),
    CONSTRAINT deadline_automation_runs_stage_check CHECK ((stage = ANY (ARRAY['DISCOVERY'::text, 'ANALYSIS'::text, 'DONE'::text]))),
    CONSTRAINT deadline_automation_runs_status_check CHECK ((status = ANY (ARRAY['RUNNING'::text, 'COMPLETED'::text, 'PARTIAL'::text, 'FAILED'::text, 'INTERRUPTED'::text]))),
    CONSTRAINT deadline_automation_runs_uf_check CHECK ((uf ~ '^[A-Z]{2}$'::text))
);

ALTER TABLE ONLY public.deadline_automation_runs FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE deadline_automation_runs; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.deadline_automation_runs IS 'Andamento da automação OAB -> prazos. Sem OAB, sem número de processo, sem teor. Sem DELETE (retenção pendente de LGPD).';


--
-- Name: deadline_expectations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deadline_expectations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    deadline_id uuid NOT NULL,
    process_number text NOT NULL,
    condition_kind text NOT NULL,
    expected_marco text NOT NULL,
    status text DEFAULT 'WAITING_EVENT'::text NOT NULL,
    evidence_kind text,
    evidence_ref text,
    event_date date,
    marco_event_kind text,
    confirmed_by uuid,
    confirmed_at timestamp with time zone,
    condition_status text DEFAULT 'NOT_VERIFIED'::text NOT NULL,
    condition_evidence_kind text,
    condition_evidence_ref text,
    condition_date date,
    condition_confirmed_by uuid,
    condition_confirmed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT deadline_expectations_check CHECK (((status <> 'WAITING_EVENT'::text) OR ((event_date IS NULL) AND (evidence_kind IS NULL) AND (evidence_ref IS NULL)))),
    CONSTRAINT deadline_expectations_check1 CHECK (((status <> 'EVENT_PROPOSED'::text) OR ((evidence_kind IS NOT NULL) AND (evidence_ref IS NOT NULL)))),
    CONSTRAINT deadline_expectations_check2 CHECK (((status <> 'EVENT_CONFIRMED'::text) OR ((confirmed_by IS NOT NULL) AND (confirmed_at IS NOT NULL) AND (event_date IS NOT NULL) AND (evidence_ref IS NOT NULL) AND (evidence_kind = ANY (ARRAY['DJEN_PUBLICATION'::text, 'HUMAN_DECLARED'::text]))))),
    CONSTRAINT deadline_expectations_check3 CHECK (((status = ANY (ARRAY['EVENT_PROPOSED'::text, 'EVENT_CONFIRMED'::text])) = (marco_event_kind IS NOT NULL))),
    CONSTRAINT deadline_expectations_check4 CHECK (((expected_marco <> 'INTIMACAO_SUBSEQUENTE'::text) OR (marco_event_kind IS NULL) OR (marco_event_kind = 'INTIMACAO_POSTERIOR'::text))),
    CONSTRAINT deadline_expectations_check5 CHECK (((expected_marco <> 'DATA_DO_EVENTO'::text) OR (marco_event_kind IS NULL) OR (marco_event_kind = 'DATA_DO_EVENTO'::text))),
    CONSTRAINT deadline_expectations_check6 CHECK (((condition_status <> 'NOT_VERIFIED'::text) OR ((condition_evidence_kind IS NULL) AND (condition_evidence_ref IS NULL) AND (condition_date IS NULL) AND (condition_confirmed_by IS NULL)))),
    CONSTRAINT deadline_expectations_check7 CHECK (((condition_status <> 'EVIDENCE_PROPOSED'::text) OR ((condition_evidence_kind IS NOT NULL) AND (condition_evidence_ref IS NOT NULL)))),
    CONSTRAINT deadline_expectations_check8 CHECK (((condition_status <> 'CONFIRMED_BY_HUMAN'::text) OR ((condition_confirmed_by IS NOT NULL) AND (condition_confirmed_at IS NOT NULL) AND (condition_date IS NOT NULL) AND (condition_evidence_ref IS NOT NULL) AND (condition_evidence_kind = ANY (ARRAY['DJEN_PUBLICATION'::text, 'HUMAN_DECLARED'::text]))))),
    CONSTRAINT deadline_expectations_condition_evidence_kind_check CHECK (((condition_evidence_kind IS NULL) OR (condition_evidence_kind = ANY (ARRAY['DJEN_PUBLICATION'::text, 'DATAJUD_MOVEMENT_INDICATION'::text, 'HUMAN_DECLARED'::text])))),
    CONSTRAINT deadline_expectations_condition_evidence_ref_check CHECK (((condition_evidence_ref IS NULL) OR ((char_length(condition_evidence_ref) >= 1) AND (char_length(condition_evidence_ref) <= 120)))),
    CONSTRAINT deadline_expectations_condition_kind_check CHECK ((condition_kind = ANY (ARRAY['CALCULO_APRESENTADO'::text, 'JUNTADA_DOCUMENTO'::text, 'MANIFESTACAO_OUTRA_PARTE'::text, 'PERICIA_REALIZADA'::text, 'INTIMACAO_ESPECIFICA'::text, 'CIENCIA_EFETIVA'::text, 'OUTRO'::text]))),
    CONSTRAINT deadline_expectations_condition_status_check CHECK ((condition_status = ANY (ARRAY['NOT_VERIFIED'::text, 'EVIDENCE_PROPOSED'::text, 'CONFIRMED_BY_HUMAN'::text]))),
    CONSTRAINT deadline_expectations_evidence_kind_check CHECK (((evidence_kind IS NULL) OR (evidence_kind = ANY (ARRAY['DJEN_PUBLICATION'::text, 'DATAJUD_MOVEMENT_INDICATION'::text, 'HUMAN_DECLARED'::text])))),
    CONSTRAINT deadline_expectations_evidence_ref_check CHECK (((evidence_ref IS NULL) OR ((char_length(evidence_ref) >= 1) AND (char_length(evidence_ref) <= 120)))),
    CONSTRAINT deadline_expectations_expected_marco_check CHECK ((expected_marco = ANY (ARRAY['INTIMACAO_SUBSEQUENTE'::text, 'DATA_DO_EVENTO'::text, 'NAO_DETERMINADO'::text]))),
    CONSTRAINT deadline_expectations_marco_event_kind_check CHECK (((marco_event_kind IS NULL) OR (marco_event_kind = ANY (ARRAY['INTIMACAO_POSTERIOR'::text, 'DATA_DO_EVENTO'::text])))),
    CONSTRAINT deadline_expectations_process_number_check CHECK ((process_number ~ '^[0-9]{1,25}$'::text)),
    CONSTRAINT deadline_expectations_status_check CHECK ((status = ANY (ARRAY['WAITING_EVENT'::text, 'EVENT_PROPOSED'::text, 'EVENT_CONFIRMED'::text, 'EXPIRED'::text, 'DISMISSED'::text])))
);

ALTER TABLE ONLY public.deadline_expectations FORCE ROW LEVEL SECURITY;


--
-- Name: idempotency_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.idempotency_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    key text NOT NULL,
    operation text NOT NULL,
    request_hash text NOT NULL,
    status text NOT NULL,
    response_status integer,
    response_body jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT idempotency_keys_status_check CHECK ((status = ANY (ARRAY['IN_PROGRESS'::text, 'COMPLETED'::text])))
);

ALTER TABLE ONLY public.idempotency_keys FORCE ROW LEVEL SECURITY;


--
-- Name: identities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.identities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email_normalized text NOT NULL,
    password_hash text NOT NULL,
    email_verified_at timestamp with time zone,
    onboarding_required boolean DEFAULT true NOT NULL,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    password_changed_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT identities_email_normalized_check CHECK (((email_normalized = lower(email_normalized)) AND ((char_length(email_normalized) >= 3) AND (char_length(email_normalized) <= 254)))),
    CONSTRAINT identities_status_check CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'SUSPENDED'::text])))
);


--
-- Name: memberships; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.memberships (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    profile_id uuid NOT NULL
);

ALTER TABLE ONLY public.memberships FORCE ROW LEVEL SECURITY;


--
-- Name: monitored_advocates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.monitored_advocates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    uf character(2) NOT NULL,
    identity_hmac text NOT NULL,
    key_id text NOT NULL,
    canon_version smallint DEFAULT 1 NOT NULL,
    oab_hint text NOT NULL,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    origin text DEFAULT 'HUMAN'::text NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deactivated_by uuid,
    deactivated_at timestamp with time zone,
    deactivation_reason text,
    rekeyed_at timestamp with time zone,
    CONSTRAINT monitored_advocates_check CHECK (((status = 'INACTIVE'::text) = ((deactivated_at IS NOT NULL) AND (deactivated_by IS NOT NULL) AND (deactivation_reason IS NOT NULL)))),
    CONSTRAINT monitored_advocates_deactivation_reason_check CHECK (((deactivation_reason IS NULL) OR (deactivation_reason = ANY (ARRAY['SUBSTITUIDO'::text, 'CADASTRO_INCORRETO'::text, 'NAO_MONITORADO_MAIS'::text])))),
    CONSTRAINT monitored_advocates_identity_hmac_check CHECK ((identity_hmac ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT monitored_advocates_key_id_check CHECK ((key_id ~ '^[A-Za-z0-9_-]{1,32}$'::text)),
    CONSTRAINT monitored_advocates_oab_hint_check CHECK (((char_length(oab_hint) >= 1) AND (char_length(oab_hint) <= 3))),
    CONSTRAINT monitored_advocates_origin_check CHECK ((origin = 'HUMAN'::text)),
    CONSTRAINT monitored_advocates_status_check CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'INACTIVE'::text]))),
    CONSTRAINT monitored_advocates_uf_check CHECK ((uf ~ '^[A-Z]{2}$'::text))
);

ALTER TABLE ONLY public.monitored_advocates FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE monitored_advocates; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.monitored_advocates IS 'Identidade por HMAC (sem OAB). Retenção e eliminação definitiva pendentes de decisão de LGPD; sem DELETE.';


--
-- Name: oab_claims; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oab_claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identity_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    uf character(2) NOT NULL,
    global_hmac text NOT NULL,
    key_id text NOT NULL,
    oab_hint text NOT NULL,
    oab_ciphertext text,
    reference_name text,
    name_source text NOT NULL,
    status text DEFAULT 'PENDING_IDENTITY_VERIFICATION'::text NOT NULL,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oab_claims_global_hmac_check CHECK ((global_hmac ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT oab_claims_key_id_check CHECK ((key_id ~ '^[A-Za-z0-9_-]{1,32}$'::text)),
    CONSTRAINT oab_claims_name_source_check CHECK ((name_source = ANY (ARRAY['DJEN_REFERENCE'::text, 'NONE'::text, 'CNA_OFFICIAL'::text]))),
    CONSTRAINT oab_claims_oab_hint_check CHECK (((char_length(oab_hint) >= 1) AND (char_length(oab_hint) <= 3))),
    CONSTRAINT oab_claims_status_check CHECK ((status = ANY (ARRAY['PENDING_IDENTITY_VERIFICATION'::text, 'VERIFIED'::text, 'REJECTED'::text, 'REVOKED'::text]))),
    CONSTRAINT oab_claims_uf_check CHECK ((uf ~ '^[A-Z]{2}$'::text))
);


--
-- Name: oab_declarations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oab_declarations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    claim_id uuid NOT NULL,
    text_version text NOT NULL,
    text_sha256 text NOT NULL,
    declared_at timestamp with time zone DEFAULT now() NOT NULL,
    proves_ownership boolean DEFAULT false NOT NULL,
    CONSTRAINT oab_declarations_proves_ownership_check CHECK ((proves_ownership = false)),
    CONSTRAINT oab_declarations_text_sha256_check CHECK ((text_sha256 ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: oab_verification_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oab_verification_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    claim_id uuid NOT NULL,
    actor_identity_id uuid,
    action text NOT NULL,
    evidence_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    justification text,
    before_status text,
    after_status text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: oab_verification_evidence; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oab_verification_evidence (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    claim_id uuid NOT NULL,
    kind text NOT NULL,
    recorded_by uuid,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    payload jsonb NOT NULL,
    content_sha256 text NOT NULL,
    CONSTRAINT oab_verification_evidence_content_sha256_check CHECK ((content_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT oab_verification_evidence_kind_check CHECK ((kind = ANY (ARRAY['REVIEWER_OFFICIAL_CONSULT'::text, 'OFFICIAL_REGISTRY_MATCH'::text, 'ICP_BRASIL_SIGNATURE'::text])))
);


--
-- Name: outbox_effects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.outbox_effects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    outbox_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    effect_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: platform_reviewers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.platform_reviewers (
    identity_id uuid NOT NULL,
    active boolean DEFAULT true NOT NULL,
    granted_by text NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: process_deadline_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.process_deadline_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    deadline_id uuid NOT NULL,
    revision_no integer NOT NULL,
    action text NOT NULL,
    actor_kind text NOT NULL,
    actor_user_id uuid,
    from_status text,
    to_status text NOT NULL,
    due_date date,
    previous_due_date date,
    justification text,
    calc_version text,
    calendar_version text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT process_deadline_revisions_action_check CHECK ((action = ANY (ARRAY['SUGGESTED'::text, 'RECALCULATED'::text, 'FLAGGED_FOR_REVIEW'::text, 'CONFIRMED'::text, 'CORRECTED'::text, 'MANUAL_REGISTERED'::text, 'DISMISSED'::text, 'CANCELLED'::text]))),
    CONSTRAINT process_deadline_revisions_actor_kind_check CHECK ((actor_kind = ANY (ARRAY['HUMAN'::text, 'SYSTEM'::text]))),
    CONSTRAINT process_deadline_revisions_check CHECK (((actor_kind = 'SYSTEM'::text) OR (actor_user_id IS NOT NULL))),
    CONSTRAINT process_deadline_revisions_justification_check CHECK (((justification IS NULL) OR (char_length(justification) <= 2000))),
    CONSTRAINT process_deadline_revisions_revision_no_check CHECK ((revision_no >= 1))
);

ALTER TABLE ONLY public.process_deadline_revisions FORCE ROW LEVEL SECURITY;


--
-- Name: COLUMN process_deadline_revisions.justification; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.process_deadline_revisions.justification IS 'Texto livre do advogado. Retencao e eliminacao pendentes de decisao (LGPD). Nunca vai para auditoria nem logs.';


--
-- Name: process_deadlines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.process_deadlines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    publication_ref text NOT NULL,
    process_number text NOT NULL,
    rule_id text NOT NULL,
    origin text NOT NULL,
    candidate_status text,
    status text DEFAULT 'PENDING_REVIEW'::text NOT NULL,
    availability_date date,
    communication_type text,
    text_sha256 text,
    extractor_version text,
    review_reasons text[] DEFAULT '{}'::text[] NOT NULL,
    calc_validation_status text,
    suggested_due_date date,
    calc jsonb,
    calc_version text,
    calendar_version text,
    due_date date,
    due_date_source text,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_basis text,
    needs_review boolean DEFAULT false NOT NULL,
    needs_review_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    act_kind text,
    recipient_class text,
    recipient_evidence jsonb,
    rule_catalog_version text,
    notices jsonb,
    CONSTRAINT process_deadlines_calc_validation_status_check CHECK ((calc_validation_status = ANY (ARRAY['SUGGESTED'::text, 'REQUIRES_REVIEW'::text, 'UNSUPPORTED_RULE'::text, 'CALENDAR_GAP'::text]))),
    CONSTRAINT process_deadlines_candidate_status_check CHECK ((candidate_status = ANY (ARRAY['POTENTIAL'::text, 'EXPLICIT_DURATION'::text, 'REQUIRES_REVIEW'::text, 'UNSUPPORTED_RULE'::text]))),
    CONSTRAINT process_deadlines_check CHECK (((status <> ALL (ARRAY['CONFIRMED'::text, 'CORRECTED'::text])) OR ((due_date IS NOT NULL) AND (due_date_source IS NOT NULL) AND (decided_by IS NOT NULL) AND (decided_at IS NOT NULL) AND (decision_basis IS NOT NULL)))),
    CONSTRAINT process_deadlines_check1 CHECK (((status <> 'CONFIRMED'::text) OR ((due_date_source = 'SYSTEM_CALCULATED'::text) AND (calc_validation_status = 'SUGGESTED'::text) AND (due_date = suggested_due_date)))),
    CONSTRAINT process_deadlines_check2 CHECK (((status <> 'CORRECTED'::text) OR (due_date_source = 'HUMAN_MANUAL'::text))),
    CONSTRAINT process_deadlines_check3 CHECK (((origin <> 'HUMAN_MANUAL'::text) OR (candidate_status IS NULL))),
    CONSTRAINT process_deadlines_communication_type_check CHECK (((communication_type IS NULL) OR (char_length(communication_type) <= 80))),
    CONSTRAINT process_deadlines_decision_basis_check CHECK (((decision_basis IS NULL) OR ((char_length(decision_basis) >= 10) AND (char_length(decision_basis) <= 2000)))),
    CONSTRAINT process_deadlines_due_date_source_check CHECK ((due_date_source = ANY (ARRAY['SYSTEM_CALCULATED'::text, 'HUMAN_MANUAL'::text]))),
    CONSTRAINT process_deadlines_origin_check CHECK ((origin = ANY (ARRAY['EXTRACTED'::text, 'HUMAN_MANUAL'::text]))),
    CONSTRAINT process_deadlines_process_number_check CHECK ((process_number ~ '^[0-9]{1,25}$'::text)),
    CONSTRAINT process_deadlines_publication_ref_check CHECK (((char_length(publication_ref) >= 1) AND (char_length(publication_ref) <= 64))),
    CONSTRAINT process_deadlines_recipient_class_check CHECK (((recipient_class IS NULL) OR (recipient_class = ANY (ARRAY['CONFIRMED'::text, 'PROBABLE'::text, 'UNIDENTIFIED'::text, 'THIRD_PARTY'::text, 'CONFLICTING'::text])))),
    CONSTRAINT process_deadlines_rule_id_check CHECK (((char_length(rule_id) >= 1) AND (char_length(rule_id) <= 80))),
    CONSTRAINT process_deadlines_status_check CHECK ((status = ANY (ARRAY['SUGGESTED'::text, 'PENDING_REVIEW'::text, 'CONFIRMED'::text, 'CORRECTED'::text, 'DISMISSED'::text, 'CANCELLED'::text]))),
    CONSTRAINT process_deadlines_suggested_needs_recipient CHECK (((status <> 'SUGGESTED'::text) OR (origin = 'HUMAN_MANUAL'::text) OR (recipient_class = 'CONFIRMED'::text) OR (recipient_class IS NULL))),
    CONSTRAINT process_deadlines_text_sha256_check CHECK (((text_sha256 IS NULL) OR (text_sha256 ~ '^[0-9a-f]{64}$'::text)))
);

ALTER TABLE ONLY public.process_deadlines FORCE ROW LEVEL SECURITY;


--
-- Name: COLUMN process_deadlines.decision_basis; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.process_deadlines.decision_basis IS 'Texto livre do advogado. Retencao e eliminacao pendentes de decisao (LGPD). Nunca vai para auditoria nem logs.';


--
-- Name: COLUMN process_deadlines.recipient_evidence; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.process_deadlines.recipient_evidence IS 'Somente enums e booleanos; nunca nomes, OAB ou teor.';


--
-- Name: process_representations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.process_representations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    process_number text NOT NULL,
    advocate_id uuid NOT NULL,
    pole text NOT NULL,
    origin text DEFAULT 'HUMAN'::text NOT NULL,
    proves_habilitation boolean DEFAULT false NOT NULL,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    supersedes_id uuid,
    declared_by uuid NOT NULL,
    declared_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_by uuid,
    ended_at timestamp with time zone,
    end_reason text,
    CONSTRAINT process_representations_check CHECK (((status = 'ACTIVE'::text) = ((ended_at IS NULL) AND (end_reason IS NULL)))),
    CONSTRAINT process_representations_end_reason_check CHECK (((end_reason IS NULL) OR (end_reason = ANY (ARRAY['CORRIGIDO'::text, 'DECLARACAO_INCORRETA'::text, 'REPRESENTACAO_ENCERRADA'::text, 'ADVOGADO_DESATIVADO'::text])))),
    CONSTRAINT process_representations_origin_check CHECK ((origin = 'HUMAN'::text)),
    CONSTRAINT process_representations_pole_check CHECK ((pole = ANY (ARRAY['ATIVO'::text, 'PASSIVO'::text, 'TERCEIRO'::text]))),
    CONSTRAINT process_representations_process_number_check CHECK ((process_number ~ '^[0-9]{1,25}$'::text)),
    CONSTRAINT process_representations_proves_habilitation_check CHECK ((proves_habilitation = false)),
    CONSTRAINT process_representations_status_check CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'SUPERSEDED'::text, 'WITHDRAWN'::text])))
);

ALTER TABLE ONLY public.process_representations FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE process_representations; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.process_representations IS 'Declaração humana de polo: NÃO comprova habilitação nem concede acesso. Retenção pendente de decisão de LGPD; sem DELETE.';


--
-- Name: profile_capabilities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profile_capabilities (
    profile_id uuid NOT NULL,
    capability text NOT NULL
);

ALTER TABLE ONLY public.profile_capabilities FORCE ROW LEVEL SECURITY;


--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    id text NOT NULL,
    checksum text NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: signup_drafts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.signup_drafts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token_hash text NOT NULL,
    email_normalized text NOT NULL,
    password_hash text NOT NULL,
    uf character(2) NOT NULL,
    global_hmac text NOT NULL,
    key_id text NOT NULL,
    oab_hint text NOT NULL,
    oab_ciphertext text NOT NULL,
    reference_name text,
    name_source text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT signup_drafts_global_hmac_check CHECK ((global_hmac ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT signup_drafts_key_id_check CHECK ((key_id ~ '^[A-Za-z0-9_-]{1,32}$'::text)),
    CONSTRAINT signup_drafts_name_source_check CHECK ((name_source = ANY (ARRAY['DJEN_REFERENCE'::text, 'NONE'::text]))),
    CONSTRAINT signup_drafts_oab_hint_check CHECK (((char_length(oab_hint) >= 1) AND (char_length(oab_hint) <= 3))),
    CONSTRAINT signup_drafts_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT signup_drafts_uf_check CHECK ((uf ~ '^[A-Z]{2}$'::text))
);


--
-- Name: tenants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tenants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenants_status_check CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'SUSPENDED'::text])))
);

ALTER TABLE ONLY public.tenants FORCE ROW LEVEL SECURITY;


--
-- Name: tracked_processes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracked_processes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    process_number text NOT NULL,
    discovered_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_publication_at date,
    datajud_quality text DEFAULT 'NONE'::text NOT NULL,
    snapshot jsonb,
    movement_count integer DEFAULT 0 NOT NULL,
    source_updated_at text,
    source_timestamp text,
    sigilo_level integer,
    collected_at timestamp with time zone,
    last_item_status text,
    last_attempt_at timestamp with time zone,
    origin_run_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tracked_processes_check CHECK (((datajud_quality = ANY (ARRAY['PARTIAL'::text, 'CONCLUSIVE'::text])) = (snapshot IS NOT NULL))),
    CONSTRAINT tracked_processes_datajud_quality_check CHECK ((datajud_quality = ANY (ARRAY['NONE'::text, 'PARTIAL'::text, 'CONCLUSIVE'::text, 'NOT_FOUND'::text]))),
    CONSTRAINT tracked_processes_process_number_check CHECK ((process_number ~ '^[0-9]{1,25}$'::text))
);

ALTER TABLE ONLY public.tracked_processes FORCE ROW LEVEL SECURITY;


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    email text NOT NULL,
    password_hash text NOT NULL,
    display_name text NOT NULL,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    identity_id uuid,
    CONSTRAINT users_status_check CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'SUSPENDED'::text])))
);

ALTER TABLE ONLY public.users FORCE ROW LEVEL SECURITY;


--
-- Name: access_profiles access_profiles_id_tenant_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.access_profiles
    ADD CONSTRAINT access_profiles_id_tenant_id_key UNIQUE (id, tenant_id);


--
-- Name: access_profiles access_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.access_profiles
    ADD CONSTRAINT access_profiles_pkey PRIMARY KEY (id);


--
-- Name: access_profiles access_profiles_tenant_id_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.access_profiles
    ADD CONSTRAINT access_profiles_tenant_id_code_key UNIQUE (tenant_id, code);


--
-- Name: audit_events audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_pkey PRIMARY KEY (id);


--
-- Name: auth_sessions auth_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_pkey PRIMARY KEY (jti);


--
-- Name: auth_tokens auth_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_tokens
    ADD CONSTRAINT auth_tokens_pkey PRIMARY KEY (id);


--
-- Name: auth_tokens auth_tokens_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_tokens
    ADD CONSTRAINT auth_tokens_token_hash_key UNIQUE (token_hash);


--
-- Name: collection_items collection_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_items
    ADD CONSTRAINT collection_items_pkey PRIMARY KEY (id);


--
-- Name: collection_items collection_items_run_id_process_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_items
    ADD CONSTRAINT collection_items_run_id_process_number_key UNIQUE (run_id, process_number);


--
-- Name: collection_runs collection_runs_id_tenant_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_runs
    ADD CONSTRAINT collection_runs_id_tenant_id_key UNIQUE (id, tenant_id);


--
-- Name: collection_runs collection_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_runs
    ADD CONSTRAINT collection_runs_pkey PRIMARY KEY (id);


--
-- Name: deadline_automation_runs deadline_automation_runs_id_tenant_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deadline_automation_runs
    ADD CONSTRAINT deadline_automation_runs_id_tenant_id_key UNIQUE (id, tenant_id);


--
-- Name: deadline_automation_runs deadline_automation_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deadline_automation_runs
    ADD CONSTRAINT deadline_automation_runs_pkey PRIMARY KEY (id);


--
-- Name: deadline_expectations deadline_expectations_id_tenant_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deadline_expectations
    ADD CONSTRAINT deadline_expectations_id_tenant_id_key UNIQUE (id, tenant_id);


--
-- Name: deadline_expectations deadline_expectations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deadline_expectations
    ADD CONSTRAINT deadline_expectations_pkey PRIMARY KEY (id);


--
-- Name: deadline_expectations deadline_expectations_tenant_id_deadline_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deadline_expectations
    ADD CONSTRAINT deadline_expectations_tenant_id_deadline_id_key UNIQUE (tenant_id, deadline_id);


--
-- Name: idempotency_keys idempotency_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_pkey PRIMARY KEY (id);


--
-- Name: idempotency_keys idempotency_keys_tenant_id_operation_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_tenant_id_operation_key_key UNIQUE (tenant_id, operation, key);


--
-- Name: identities identities_email_normalized_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT identities_email_normalized_key UNIQUE (email_normalized);


--
-- Name: identities identities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT identities_pkey PRIMARY KEY (id);


--
-- Name: memberships memberships_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_pkey PRIMARY KEY (id);


--
-- Name: memberships memberships_tenant_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_tenant_id_user_id_key UNIQUE (tenant_id, user_id);


--
-- Name: monitored_advocates monitored_advocates_id_tenant_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.monitored_advocates
    ADD CONSTRAINT monitored_advocates_id_tenant_id_key UNIQUE (id, tenant_id);


--
-- Name: monitored_advocates monitored_advocates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.monitored_advocates
    ADD CONSTRAINT monitored_advocates_pkey PRIMARY KEY (id);


--
-- Name: oab_claims oab_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oab_claims
    ADD CONSTRAINT oab_claims_pkey PRIMARY KEY (id);


--
-- Name: oab_declarations oab_declarations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oab_declarations
    ADD CONSTRAINT oab_declarations_pkey PRIMARY KEY (id);


--
-- Name: oab_verification_events oab_verification_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oab_verification_events
    ADD CONSTRAINT oab_verification_events_pkey PRIMARY KEY (id);


--
-- Name: oab_verification_evidence oab_verification_evidence_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oab_verification_evidence
    ADD CONSTRAINT oab_verification_evidence_pkey PRIMARY KEY (id);


--
-- Name: outbox_effects outbox_effects_outbox_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.outbox_effects
    ADD CONSTRAINT outbox_effects_outbox_id_key UNIQUE (outbox_id);


--
-- Name: outbox_effects outbox_effects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.outbox_effects
    ADD CONSTRAINT outbox_effects_pkey PRIMARY KEY (id);


--
-- Name: outbox_events outbox_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.outbox_events
    ADD CONSTRAINT outbox_events_pkey PRIMARY KEY (id);


--
-- Name: platform_reviewers platform_reviewers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_reviewers
    ADD CONSTRAINT platform_reviewers_pkey PRIMARY KEY (identity_id);


--
-- Name: process_deadline_revisions process_deadline_revisions_deadline_id_revision_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_deadline_revisions
    ADD CONSTRAINT process_deadline_revisions_deadline_id_revision_no_key UNIQUE (deadline_id, revision_no);


--
-- Name: process_deadline_revisions process_deadline_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_deadline_revisions
    ADD CONSTRAINT process_deadline_revisions_pkey PRIMARY KEY (id);


--
-- Name: process_deadlines process_deadlines_id_tenant_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_deadlines
    ADD CONSTRAINT process_deadlines_id_tenant_id_key UNIQUE (id, tenant_id);


--
-- Name: process_deadlines process_deadlines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_deadlines
    ADD CONSTRAINT process_deadlines_pkey PRIMARY KEY (id);


--
-- Name: process_deadlines process_deadlines_tenant_id_publication_ref_process_number__key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_deadlines
    ADD CONSTRAINT process_deadlines_tenant_id_publication_ref_process_number__key UNIQUE (tenant_id, publication_ref, process_number, rule_id);


--
-- Name: process_representations process_representations_id_tenant_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_representations
    ADD CONSTRAINT process_representations_id_tenant_id_key UNIQUE (id, tenant_id);


--
-- Name: process_representations process_representations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_representations
    ADD CONSTRAINT process_representations_pkey PRIMARY KEY (id);


--
-- Name: profile_capabilities profile_capabilities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profile_capabilities
    ADD CONSTRAINT profile_capabilities_pkey PRIMARY KEY (profile_id, capability);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (id);


--
-- Name: signup_drafts signup_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signup_drafts
    ADD CONSTRAINT signup_drafts_pkey PRIMARY KEY (id);


--
-- Name: signup_drafts signup_drafts_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signup_drafts
    ADD CONSTRAINT signup_drafts_token_hash_key UNIQUE (token_hash);


--
-- Name: tenants tenants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);


--
-- Name: tenants tenants_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_slug_key UNIQUE (slug);


--
-- Name: tracked_processes tracked_processes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracked_processes
    ADD CONSTRAINT tracked_processes_pkey PRIMARY KEY (id);


--
-- Name: tracked_processes tracked_processes_tenant_id_process_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracked_processes
    ADD CONSTRAINT tracked_processes_tenant_id_process_number_key UNIQUE (tenant_id, process_number);


--
-- Name: users users_id_tenant_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_id_tenant_id_key UNIQUE (id, tenant_id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: users users_tenant_id_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_tenant_id_email_key UNIQUE (tenant_id, email);


--
-- Name: audit_events_tenant_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_events_tenant_created_idx ON public.audit_events USING btree (tenant_id, created_at DESC);


--
-- Name: auth_sessions_identity_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_identity_idx ON public.auth_sessions USING btree (identity_id) WHERE (revoked_at IS NULL);


--
-- Name: collection_items_claim_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX collection_items_claim_idx ON public.collection_items USING btree (status, next_attempt_at);


--
-- Name: collection_items_run_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX collection_items_run_idx ON public.collection_items USING btree (run_id, status);


--
-- Name: collection_runs_active_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX collection_runs_active_uq ON public.collection_runs USING btree (tenant_id, query_fingerprint) WHERE (status = ANY (ARRAY['QUEUED'::text, 'RUNNING'::text, 'PAUSED'::text]));


--
-- Name: collection_runs_claim_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX collection_runs_claim_idx ON public.collection_runs USING btree (status, discovery_done, created_at);


--
-- Name: deadline_automation_runs_running_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX deadline_automation_runs_running_uq ON public.deadline_automation_runs USING btree (tenant_id) WHERE (status = 'RUNNING'::text);


--
-- Name: deadline_automation_runs_tenant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX deadline_automation_runs_tenant_idx ON public.deadline_automation_runs USING btree (tenant_id, started_at DESC);


--
-- Name: deadline_expectations_process_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX deadline_expectations_process_idx ON public.deadline_expectations USING btree (tenant_id, process_number);


--
-- Name: monitored_advocates_active_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX monitored_advocates_active_uq ON public.monitored_advocates USING btree (tenant_id, uf, identity_hmac) WHERE (status = 'ACTIVE'::text);


--
-- Name: monitored_advocates_tenant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX monitored_advocates_tenant_idx ON public.monitored_advocates USING btree (tenant_id, status);


--
-- Name: oab_claims_open_identity_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX oab_claims_open_identity_uq ON public.oab_claims USING btree (identity_id) WHERE (status = ANY (ARRAY['PENDING_IDENTITY_VERIFICATION'::text, 'VERIFIED'::text]));


--
-- Name: oab_claims_pending_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX oab_claims_pending_idx ON public.oab_claims USING btree (created_at) WHERE (status = 'PENDING_IDENTITY_VERIFICATION'::text);


--
-- Name: oab_claims_verified_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX oab_claims_verified_uq ON public.oab_claims USING btree (uf, global_hmac) WHERE (status = 'VERIFIED'::text);


--
-- Name: oab_evidence_claim_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX oab_evidence_claim_idx ON public.oab_verification_evidence USING btree (claim_id);


--
-- Name: outbox_claim_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX outbox_claim_idx ON public.outbox_events USING btree (status, created_at);


--
-- Name: outbox_effects_tenant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX outbox_effects_tenant_idx ON public.outbox_effects USING btree (tenant_id, created_at DESC);


--
-- Name: process_deadlines_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX process_deadlines_due_idx ON public.process_deadlines USING btree (tenant_id, status, COALESCE(due_date, suggested_due_date));


--
-- Name: process_deadlines_process_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX process_deadlines_process_idx ON public.process_deadlines USING btree (tenant_id, process_number);


--
-- Name: process_representations_active_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX process_representations_active_uq ON public.process_representations USING btree (tenant_id, process_number, advocate_id) WHERE (status = 'ACTIVE'::text);


--
-- Name: process_representations_process_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX process_representations_process_idx ON public.process_representations USING btree (tenant_id, process_number);


--
-- Name: users_identity_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_identity_idx ON public.users USING btree (identity_id) WHERE (identity_id IS NOT NULL);


--
-- Name: deadline_expectations deadline_expectations_guard_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER deadline_expectations_guard_trg BEFORE UPDATE ON public.deadline_expectations FOR EACH ROW EXECUTE FUNCTION app_private.deadline_expectations_guard();


--
-- Name: monitored_advocates monitored_advocates_guard_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER monitored_advocates_guard_trg BEFORE UPDATE ON public.monitored_advocates FOR EACH ROW EXECUTE FUNCTION app_private.monitored_advocates_guard();


--
-- Name: oab_verification_events oab_events_no_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER oab_events_no_update BEFORE DELETE OR UPDATE ON public.oab_verification_events FOR EACH ROW EXECUTE FUNCTION app_private.oab_events_append_only();


--
-- Name: process_deadline_revisions process_deadline_revisions_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER process_deadline_revisions_immutable BEFORE DELETE OR UPDATE ON public.process_deadline_revisions FOR EACH ROW EXECUTE FUNCTION app_private.deadline_revisions_append_only();


--
-- Name: process_deadlines process_deadlines_guard_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER process_deadlines_guard_trg BEFORE UPDATE ON public.process_deadlines FOR EACH ROW EXECUTE FUNCTION app_private.process_deadlines_guard();


--
-- Name: process_representations process_representations_guard_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER process_representations_guard_trg BEFORE UPDATE ON public.process_representations FOR EACH ROW EXECUTE FUNCTION app_private.process_representations_guard();


--
-- Name: users users_identity_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER users_identity_guard BEFORE INSERT OR UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION app_private.guard_users_identity();


--
-- Name: access_profiles access_profiles_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.access_profiles
    ADD CONSTRAINT access_profiles_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: audit_events audit_events_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: auth_sessions auth_sessions_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.identities(id);


--
-- Name: auth_tokens auth_tokens_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_tokens
    ADD CONSTRAINT auth_tokens_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.identities(id);


--
-- Name: collection_items collection_items_run_id_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_items
    ADD CONSTRAINT collection_items_run_id_tenant_id_fkey FOREIGN KEY (run_id, tenant_id) REFERENCES public.collection_runs(id, tenant_id);


--
-- Name: collection_items collection_items_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_items
    ADD CONSTRAINT collection_items_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: collection_runs collection_runs_requested_by_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_runs
    ADD CONSTRAINT collection_runs_requested_by_tenant_id_fkey FOREIGN KEY (requested_by, tenant_id) REFERENCES public.users(id, tenant_id);


--
-- Name: collection_runs collection_runs_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_runs
    ADD CONSTRAINT collection_runs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: deadline_automation_runs deadline_automation_runs_requested_by_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deadline_automation_runs
    ADD CONSTRAINT deadline_automation_runs_requested_by_tenant_id_fkey FOREIGN KEY (requested_by, tenant_id) REFERENCES public.users(id, tenant_id);


--
-- Name: deadline_automation_runs deadline_automation_runs_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deadline_automation_runs
    ADD CONSTRAINT deadline_automation_runs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: deadline_expectations deadline_expectations_condition_confirmed_by_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deadline_expectations
    ADD CONSTRAINT deadline_expectations_condition_confirmed_by_tenant_id_fkey FOREIGN KEY (condition_confirmed_by, tenant_id) REFERENCES public.users(id, tenant_id);


--
-- Name: deadline_expectations deadline_expectations_confirmed_by_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deadline_expectations
    ADD CONSTRAINT deadline_expectations_confirmed_by_tenant_id_fkey FOREIGN KEY (confirmed_by, tenant_id) REFERENCES public.users(id, tenant_id);


--
-- Name: deadline_expectations deadline_expectations_deadline_id_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deadline_expectations
    ADD CONSTRAINT deadline_expectations_deadline_id_tenant_id_fkey FOREIGN KEY (deadline_id, tenant_id) REFERENCES public.process_deadlines(id, tenant_id);


--
-- Name: deadline_expectations deadline_expectations_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deadline_expectations
    ADD CONSTRAINT deadline_expectations_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: idempotency_keys idempotency_keys_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: memberships memberships_profile_id_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_profile_id_tenant_id_fkey FOREIGN KEY (profile_id, tenant_id) REFERENCES public.access_profiles(id, tenant_id);


--
-- Name: memberships memberships_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: memberships memberships_user_id_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_user_id_tenant_id_fkey FOREIGN KEY (user_id, tenant_id) REFERENCES public.users(id, tenant_id);


--
-- Name: monitored_advocates monitored_advocates_created_by_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.monitored_advocates
    ADD CONSTRAINT monitored_advocates_created_by_tenant_id_fkey FOREIGN KEY (created_by, tenant_id) REFERENCES public.users(id, tenant_id);


--
-- Name: monitored_advocates monitored_advocates_deactivated_by_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.monitored_advocates
    ADD CONSTRAINT monitored_advocates_deactivated_by_tenant_id_fkey FOREIGN KEY (deactivated_by, tenant_id) REFERENCES public.users(id, tenant_id);


--
-- Name: monitored_advocates monitored_advocates_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.monitored_advocates
    ADD CONSTRAINT monitored_advocates_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: oab_claims oab_claims_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oab_claims
    ADD CONSTRAINT oab_claims_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.identities(id);


--
-- Name: oab_claims oab_claims_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oab_claims
    ADD CONSTRAINT oab_claims_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: oab_claims oab_claims_user_id_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oab_claims
    ADD CONSTRAINT oab_claims_user_id_tenant_id_fkey FOREIGN KEY (user_id, tenant_id) REFERENCES public.users(id, tenant_id);


--
-- Name: oab_declarations oab_declarations_claim_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oab_declarations
    ADD CONSTRAINT oab_declarations_claim_id_fkey FOREIGN KEY (claim_id) REFERENCES public.oab_claims(id);


--
-- Name: oab_verification_events oab_verification_events_actor_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oab_verification_events
    ADD CONSTRAINT oab_verification_events_actor_identity_id_fkey FOREIGN KEY (actor_identity_id) REFERENCES public.identities(id);


--
-- Name: oab_verification_events oab_verification_events_claim_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oab_verification_events
    ADD CONSTRAINT oab_verification_events_claim_id_fkey FOREIGN KEY (claim_id) REFERENCES public.oab_claims(id);


--
-- Name: oab_verification_evidence oab_verification_evidence_claim_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oab_verification_evidence
    ADD CONSTRAINT oab_verification_evidence_claim_id_fkey FOREIGN KEY (claim_id) REFERENCES public.oab_claims(id);


--
-- Name: oab_verification_evidence oab_verification_evidence_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oab_verification_evidence
    ADD CONSTRAINT oab_verification_evidence_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.identities(id);


--
-- Name: outbox_effects outbox_effects_outbox_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.outbox_effects
    ADD CONSTRAINT outbox_effects_outbox_id_fkey FOREIGN KEY (outbox_id) REFERENCES public.outbox_events(id);


--
-- Name: outbox_effects outbox_effects_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.outbox_effects
    ADD CONSTRAINT outbox_effects_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: outbox_events outbox_events_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.outbox_events
    ADD CONSTRAINT outbox_events_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: platform_reviewers platform_reviewers_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_reviewers
    ADD CONSTRAINT platform_reviewers_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.identities(id);


--
-- Name: process_deadline_revisions process_deadline_revisions_actor_user_id_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_deadline_revisions
    ADD CONSTRAINT process_deadline_revisions_actor_user_id_tenant_id_fkey FOREIGN KEY (actor_user_id, tenant_id) REFERENCES public.users(id, tenant_id);


--
-- Name: process_deadline_revisions process_deadline_revisions_deadline_id_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_deadline_revisions
    ADD CONSTRAINT process_deadline_revisions_deadline_id_tenant_id_fkey FOREIGN KEY (deadline_id, tenant_id) REFERENCES public.process_deadlines(id, tenant_id);


--
-- Name: process_deadline_revisions process_deadline_revisions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_deadline_revisions
    ADD CONSTRAINT process_deadline_revisions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: process_deadlines process_deadlines_decided_by_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_deadlines
    ADD CONSTRAINT process_deadlines_decided_by_tenant_id_fkey FOREIGN KEY (decided_by, tenant_id) REFERENCES public.users(id, tenant_id);


--
-- Name: process_deadlines process_deadlines_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_deadlines
    ADD CONSTRAINT process_deadlines_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: process_representations process_representations_advocate_id_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_representations
    ADD CONSTRAINT process_representations_advocate_id_tenant_id_fkey FOREIGN KEY (advocate_id, tenant_id) REFERENCES public.monitored_advocates(id, tenant_id);


--
-- Name: process_representations process_representations_declared_by_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_representations
    ADD CONSTRAINT process_representations_declared_by_tenant_id_fkey FOREIGN KEY (declared_by, tenant_id) REFERENCES public.users(id, tenant_id);


--
-- Name: process_representations process_representations_ended_by_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_representations
    ADD CONSTRAINT process_representations_ended_by_tenant_id_fkey FOREIGN KEY (ended_by, tenant_id) REFERENCES public.users(id, tenant_id);


--
-- Name: process_representations process_representations_supersedes_id_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_representations
    ADD CONSTRAINT process_representations_supersedes_id_tenant_id_fkey FOREIGN KEY (supersedes_id, tenant_id) REFERENCES public.process_representations(id, tenant_id);


--
-- Name: process_representations process_representations_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.process_representations
    ADD CONSTRAINT process_representations_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: profile_capabilities profile_capabilities_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profile_capabilities
    ADD CONSTRAINT profile_capabilities_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.access_profiles(id) ON DELETE CASCADE;


--
-- Name: tracked_processes tracked_processes_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracked_processes
    ADD CONSTRAINT tracked_processes_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: users users_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.identities(id);


--
-- Name: users users_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: access_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.access_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_events audit_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY audit_isolation ON public.audit_events USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: profile_capabilities capabilities_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY capabilities_isolation ON public.profile_capabilities USING ((EXISTS ( SELECT 1
   FROM public.access_profiles p
  WHERE ((p.id = profile_capabilities.profile_id) AND (p.tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.access_profiles p
  WHERE ((p.id = profile_capabilities.profile_id) AND (p.tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)))));


--
-- Name: collection_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.collection_items ENABLE ROW LEVEL SECURITY;

--
-- Name: collection_items collection_items_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY collection_items_isolation ON public.collection_items USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: collection_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.collection_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: collection_runs collection_runs_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY collection_runs_isolation ON public.collection_runs USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: deadline_automation_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.deadline_automation_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: deadline_automation_runs deadline_automation_runs_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deadline_automation_runs_isolation ON public.deadline_automation_runs USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: deadline_expectations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.deadline_expectations ENABLE ROW LEVEL SECURITY;

--
-- Name: deadline_expectations deadline_expectations_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deadline_expectations_isolation ON public.deadline_expectations USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: idempotency_keys idempotency_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY idempotency_isolation ON public.idempotency_keys USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: idempotency_keys; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;

--
-- Name: memberships; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;

--
-- Name: memberships memberships_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY memberships_isolation ON public.memberships USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: monitored_advocates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.monitored_advocates ENABLE ROW LEVEL SECURITY;

--
-- Name: monitored_advocates monitored_advocates_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY monitored_advocates_isolation ON public.monitored_advocates USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: outbox_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.outbox_events ENABLE ROW LEVEL SECURITY;

--
-- Name: outbox_events outbox_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY outbox_isolation ON public.outbox_events USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: process_deadline_revisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.process_deadline_revisions ENABLE ROW LEVEL SECURITY;

--
-- Name: process_deadline_revisions process_deadline_revisions_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY process_deadline_revisions_isolation ON public.process_deadline_revisions USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: process_deadlines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.process_deadlines ENABLE ROW LEVEL SECURITY;

--
-- Name: process_deadlines process_deadlines_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY process_deadlines_isolation ON public.process_deadlines USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: process_representations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.process_representations ENABLE ROW LEVEL SECURITY;

--
-- Name: process_representations process_representations_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY process_representations_isolation ON public.process_representations USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: profile_capabilities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profile_capabilities ENABLE ROW LEVEL SECURITY;

--
-- Name: access_profiles profiles_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_isolation ON public.access_profiles USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: tenants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;

--
-- Name: tenants tenants_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenants_isolation ON public.tenants USING ((id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: tracked_processes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tracked_processes ENABLE ROW LEVEL SECURITY;

--
-- Name: tracked_processes tracked_processes_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tracked_processes_isolation ON public.tracked_processes USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

--
-- Name: users users_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY users_isolation ON public.users USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- PostgreSQL database dump complete
--


