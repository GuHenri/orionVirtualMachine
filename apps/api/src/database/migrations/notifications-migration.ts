/**
 * Central de notificações (ADR 017, fatia A1). Migration ADITIVA.
 *
 * - `notifications`: caixa de entrada por usuário, isolada por tenant (RLS) e filtrada por usuário na API.
 * - A aplicação só LÊ e marca como lida (UPDATE apenas de `read_at`); quem cria é o worker, via função SECURITY DEFINER
 *   `app_private.notify_fanout`, idempotente por (evento do outbox, usuário).
 * - Minimização: nenhuma coluna guarda teor, partes, OAB ou saída de IA. `process_ref` só é preenchido quando o processo
 *   é comprovadamente público (o emissor decide; sigilo fail-closed).
 * - Sem DELETE para nenhum papel de runtime (retenção pendente de decisão de LGPD).
 */
export const NOTIFICATIONS_MIGRATION_SQL = `
CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  user_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('deadline.review_required', 'deadline.due_soon', 'deadline.due_today', 'deadline.overdue')),
  deadline_id UUID,
  level TEXT CHECK (level IS NULL OR level ~ '^[A-Z0-9_]{1,20}$'),
  process_ref TEXT CHECK (process_ref IS NULL OR process_ref ~ '^[0-9.\\-]{1,30}$'),
  due_date DATE,
  source_outbox_id UUID NOT NULL REFERENCES outbox_events(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at TIMESTAMPTZ,
  UNIQUE (source_outbox_id, user_id),
  FOREIGN KEY (user_id, tenant_id) REFERENCES users (id, tenant_id),
  FOREIGN KEY (deadline_id) REFERENCES process_deadlines (id)
);
CREATE INDEX notifications_inbox_idx ON notifications (tenant_id, user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications (tenant_id, user_id) WHERE read_at IS NULL;

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY notifications_isolation ON notifications
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT ON notifications TO juridico_app;
GRANT UPDATE (read_at) ON notifications TO juridico_app;

-- Distribuição (fan-out) de um evento de prazo do outbox para a caixa de entrada dos destinatários.
-- Destinatários = audienceUserIds (se houver) INTERSEÇÃO membros ativos com deadline:confirm; sem audiência, todos esses membros.
-- Idempotente: reprocessar o mesmo evento não duplica (UNIQUE source_outbox_id, user_id) e registra um único efeito.
CREATE OR REPLACE FUNCTION app_private.notify_fanout(p_outbox_id UUID, p_tenant_id UUID, p_kind TEXT, p_payload JSONB)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_deadline UUID;
  v_audience UUID[];
  v_inserted INTEGER;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM outbox_events WHERE id = p_outbox_id AND tenant_id = p_tenant_id AND event_type = p_kind) THEN
    RAISE EXCEPTION 'NOTIFY_EVENT_MISMATCH';
  END IF;
  v_deadline := NULLIF(p_payload->>'deadlineId', '')::uuid;
  IF v_deadline IS NOT NULL AND NOT EXISTS (SELECT 1 FROM process_deadlines WHERE id = v_deadline AND tenant_id = p_tenant_id) THEN
    RAISE EXCEPTION 'NOTIFY_DEADLINE_NOT_IN_TENANT';
  END IF;
  SELECT COALESCE(array_agg(x::uuid), '{}') INTO v_audience
    FROM jsonb_array_elements_text(COALESCE(p_payload->'audienceUserIds', '[]'::jsonb)) AS x;

  WITH eligible AS (
    SELECT u.id AS user_id
      FROM users u
      JOIN memberships m ON m.user_id = u.id AND m.tenant_id = u.tenant_id
      JOIN profile_capabilities pc ON pc.profile_id = m.profile_id AND pc.capability = 'deadline:confirm'
     WHERE u.tenant_id = p_tenant_id AND u.status = 'ACTIVE'
  ), targets AS (
    SELECT user_id FROM eligible
     WHERE cardinality(v_audience) = 0 OR user_id = ANY (v_audience)
  ), ins AS (
    INSERT INTO notifications (tenant_id, user_id, kind, deadline_id, level, process_ref, due_date, source_outbox_id)
    SELECT p_tenant_id, t.user_id, p_kind, v_deadline,
           NULLIF(p_payload->>'level', ''), NULLIF(p_payload->>'processRef', ''), NULLIF(p_payload->>'dueDate', '')::date, p_outbox_id
      FROM targets t
    ON CONFLICT (source_outbox_id, user_id) DO NOTHING
    RETURNING 1
  )
  SELECT count(*)::int INTO v_inserted FROM ins;

  PERFORM app_private.record_outbox_effect(p_outbox_id, p_tenant_id, 'notify:' || p_kind);
  RETURN v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION app_private.notify_fanout(UUID, UUID, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.notify_fanout(UUID, UUID, TEXT, JSONB) TO juridico_worker;

COMMENT ON TABLE notifications IS 'Caixa de entrada por usuário (ADR 017). Sem teor, partes, OAB ou saída de IA. Criada só pelo worker (notify_fanout). Sem DELETE (retenção pendente de LGPD).';
`;
