/**
 * Coleta Processual: fila e persistência (DJEN → DataJud) em PostgreSQL.
 * Migration exclusivamente aditiva: nenhuma tabela, coluna, policy ou grant existente é alterada.
 *
 * Privilégios:
 *  - `juridico_worker` NÃO recebe nenhum grant em tabela. Opera só por funções SECURITY DEFINER em `app_private`,
 *    que derivam o tenant da linha reivindicada (nunca de parâmetro) e conferem o dono do lease.
 *  - `juridico_app` lê as três tabelas sob RLS, cria execuções e altera apenas colunas de controle.
 *  - Dependência herdada do outbox: o dono das funções ignora RLS (superuser/BYPASSRLS), como em `claim_outbox`.
 */
export const COLLECTION_MIGRATION_SQL = `
CREATE TABLE collection_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  requested_by UUID,
  origin TEXT NOT NULL CHECK (origin IN ('HUMAN', 'SYSTEM')),
  mode TEXT NOT NULL CHECK (mode IN ('FULL', 'INCREMENTAL')),
  status TEXT NOT NULL DEFAULT 'QUEUED'
    CHECK (status IN ('QUEUED', 'RUNNING', 'PAUSED', 'COMPLETED', 'COMPLETED_WITH_GAPS', 'FAILED', 'CANCELLED')),
  -- Somente o necessario para descobrir e retomar (OAB, UF, tamanho de pagina, janela). Esvaziado pela politica de retencao.
  query JSONB NOT NULL,
  query_fingerprint TEXT NOT NULL,
  discovery_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  discovery_done BOOLEAN NOT NULL DEFAULT false,
  pause_reason TEXT,
  next_attempt_at TIMESTAMPTZ,
  locked_by TEXT,
  locked_until TIMESTAMPTZ,
  correlation_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  UNIQUE (id, tenant_id),
  FOREIGN KEY (requested_by, tenant_id) REFERENCES users (id, tenant_id)
);

-- Uma execucao ativa por tenant e consulta.
CREATE UNIQUE INDEX collection_runs_active_uq
  ON collection_runs (tenant_id, query_fingerprint)
  WHERE status IN ('QUEUED', 'RUNNING', 'PAUSED');
CREATE INDEX collection_runs_claim_idx ON collection_runs (status, discovery_done, created_at);

CREATE TABLE collection_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  run_id UUID NOT NULL,
  process_number TEXT NOT NULL CHECK (process_number ~ '^[0-9]{1,25}$'),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'RUNNING', 'CONCLUSIVE_DATA', 'CONCLUSIVE_NOT_FOUND', 'INCOMPLETE',
                      'FAILED_PERMANENT', 'SKIPPED_SIGILO', 'SKIPPED_INVALID_NUMBER')),
  attempts INT NOT NULL DEFAULT 0,
  -- NULL em item que nao deve ser reivindicado de novo (terminal ou tentativas esgotadas).
  next_attempt_at TIMESTAMPTZ DEFAULT now(),
  last_reason TEXT,
  last_failure_code TEXT,
  last_http_status INT,
  last_duration_ms INT,
  anomaly TEXT,
  locked_by TEXT,
  locked_until TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_id, process_number),
  FOREIGN KEY (run_id, tenant_id) REFERENCES collection_runs (id, tenant_id)
);
CREATE INDEX collection_items_claim_idx ON collection_items (status, next_attempt_at);
CREATE INDEX collection_items_run_idx ON collection_items (run_id, status);

CREATE TABLE tracked_processes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  process_number TEXT NOT NULL CHECK (process_number ~ '^[0-9]{1,25}$'),
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_publication_at DATE,
  -- ?ltimo resultado valido do DataJud. So e rebaixado pela politica de retencao, nunca por falha posterior.
  datajud_quality TEXT NOT NULL DEFAULT 'NONE' CHECK (datajud_quality IN ('NONE', 'PARTIAL', 'CONCLUSIVE', 'NOT_FOUND')),
  snapshot JSONB,
  movement_count INT NOT NULL DEFAULT 0,
  source_updated_at TEXT,
  source_timestamp TEXT,
  sigilo_level INT,
  collected_at TIMESTAMPTZ,
  last_item_status TEXT,
  last_attempt_at TIMESTAMPTZ,
  origin_run_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, process_number),
  CHECK ((datajud_quality IN ('PARTIAL', 'CONCLUSIVE')) = (snapshot IS NOT NULL))
);

ALTER TABLE collection_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE collection_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY collection_runs_isolation ON collection_runs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE collection_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE collection_items FORCE ROW LEVEL SECURITY;
CREATE POLICY collection_items_isolation ON collection_items
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE tracked_processes ENABLE ROW LEVEL SECURITY;
ALTER TABLE tracked_processes FORCE ROW LEVEL SECURITY;
CREATE POLICY tracked_processes_isolation ON tracked_processes
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT ON collection_runs, collection_items, tracked_processes TO juridico_app;
GRANT INSERT ON collection_runs TO juridico_app;
GRANT UPDATE (status, next_attempt_at, pause_reason, updated_at) ON collection_runs TO juridico_app;
GRANT UPDATE (status, attempts, next_attempt_at, updated_at) ON collection_items TO juridico_app;

-- Encerramento: nenhum item aberto -> fecha a execucao e audita (origem: worker). Interna, sem grant.
CREATE OR REPLACE FUNCTION app_private.finish_collection_run_if_done(p_run_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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

-- Descoberta: reivindica uma execucao que ainda precisa listar processos no DJEN.
CREATE OR REPLACE FUNCTION app_private.claim_collection_run(p_worker TEXT, p_lease_seconds INT)
RETURNS TABLE (out_run_id UUID, out_tenant_id UUID, out_mode TEXT, out_query JSONB, out_discovery_state JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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

-- Checkpoint da descoberta. p_processes: [{numero, ultimaPublicacao?, invalido?}]. So numero e data de publicacao.
CREATE OR REPLACE FUNCTION app_private.record_collection_discovery(
  p_run_id UUID, p_worker TEXT, p_processes JSONB, p_state JSONB, p_done BOOLEAN, p_refresh_hours INT, p_lease_seconds INT
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
$$;

CREATE OR REPLACE FUNCTION app_private.pause_collection_run(p_run_id UUID, p_worker TEXT, p_reason TEXT, p_resume_after_seconds INT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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

CREATE OR REPLACE FUNCTION app_private.release_collection_run(p_run_id UUID, p_worker TEXT)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  UPDATE collection_runs
  SET status = 'QUEUED', locked_by = NULL, locked_until = NULL, updated_at = now()
  WHERE id = p_run_id AND locked_by = p_worker AND status = 'RUNNING' AND discovery_done = false;
$$;

CREATE OR REPLACE FUNCTION app_private.fail_collection_run(p_run_id UUID, p_worker TEXT, p_reason TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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

-- Item: reivindica o proximo processo elegivel. O tenant sai da linha, nunca de parametro.
CREATE OR REPLACE FUNCTION app_private.claim_collection_item(p_worker TEXT, p_lease_seconds INT)
RETURNS TABLE (out_item_id UUID, out_run_id UUID, out_tenant_id UUID, out_process_number TEXT, out_attempts INT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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

-- Estado do ultimo resultado guardado, para a politica decidir (leitura restrita ao item reivindicado).
CREATE OR REPLACE FUNCTION app_private.collection_item_context(p_item_id UUID, p_worker TEXT)
RETURNS TABLE (out_quality TEXT, out_movement_count INT, out_source_updated_at TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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

-- Resultado do item. A politica (TS) decide REPLACE/TOUCH/KEEP; aqui vale a trava final: um resultado conclusivo
-- com dados nunca e degradado por resposta parcial ou vazia, mesmo se o chamador pedir.
CREATE OR REPLACE FUNCTION app_private.record_collection_outcome(
  p_item_id UUID, p_worker TEXT, p_status TEXT, p_retry_delay_ms INT, p_reason TEXT, p_failure_code TEXT,
  p_http_status INT, p_duration_ms INT, p_decision TEXT, p_anomaly TEXT, p_candidate JSONB,
  p_pause TEXT, p_pause_seconds INT
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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

-- Encerramento limpo do worker: devolve o item sem contar a tentativa.
CREATE OR REPLACE FUNCTION app_private.release_collection_item(p_item_id UUID, p_worker TEXT)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  UPDATE collection_items
  SET status = 'PENDING', attempts = GREATEST(attempts - 1, 0), next_attempt_at = now(),
      locked_by = NULL, locked_until = NULL, updated_at = now()
  WHERE id = p_item_id AND locked_by = p_worker AND status = 'RUNNING';
$$;

-- Retencao/exclusao: execucao por operacao (dono do banco). Sem valores padrao e sem grant: cada prazo e decisao explicita
-- (ver Docs/architecture/POLITICA-RETENCAO-COLETA.md). Atua so no tenant informado e registra auditoria com contagens.
CREATE OR REPLACE FUNCTION app_private.purge_collection_data(
  p_tenant_id UUID, p_runs_before TIMESTAMPTZ, p_query_before TIMESTAMPTZ, p_snapshots_before TIMESTAMPTZ
)
RETURNS TABLE (out_queries_cleared INT, out_items_deleted INT, out_runs_deleted INT, out_tracked_deleted INT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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

REVOKE ALL ON FUNCTION app_private.finish_collection_run_if_done(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.claim_collection_run(TEXT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.record_collection_discovery(UUID, TEXT, JSONB, JSONB, BOOLEAN, INT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.pause_collection_run(UUID, TEXT, TEXT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.release_collection_run(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.fail_collection_run(UUID, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.claim_collection_item(TEXT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.collection_item_context(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.record_collection_outcome(UUID, TEXT, TEXT, INT, TEXT, TEXT, INT, INT, TEXT, TEXT, JSONB, TEXT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.release_collection_item(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.purge_collection_data(UUID, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app_private.claim_collection_run(TEXT, INT) TO juridico_worker;
GRANT EXECUTE ON FUNCTION app_private.record_collection_discovery(UUID, TEXT, JSONB, JSONB, BOOLEAN, INT, INT) TO juridico_worker;
GRANT EXECUTE ON FUNCTION app_private.pause_collection_run(UUID, TEXT, TEXT, INT) TO juridico_worker;
GRANT EXECUTE ON FUNCTION app_private.release_collection_run(UUID, TEXT) TO juridico_worker;
GRANT EXECUTE ON FUNCTION app_private.fail_collection_run(UUID, TEXT, TEXT) TO juridico_worker;
GRANT EXECUTE ON FUNCTION app_private.claim_collection_item(TEXT, INT) TO juridico_worker;
GRANT EXECUTE ON FUNCTION app_private.collection_item_context(UUID, TEXT) TO juridico_worker;
GRANT EXECUTE ON FUNCTION app_private.record_collection_outcome(UUID, TEXT, TEXT, INT, TEXT, TEXT, INT, INT, TEXT, TEXT, JSONB, TEXT, INT) TO juridico_worker;
GRANT EXECUTE ON FUNCTION app_private.release_collection_item(UUID, TEXT) TO juridico_worker;
`;
