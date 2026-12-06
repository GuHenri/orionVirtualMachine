/**
 * Módulo de Prazos Processuais: persistência de candidatos/prazos e trilha de revisões.
 * Migration exclusivamente ADITIVA: nenhuma tabela, coluna, policy ou grant existente é alterada. A única escrita em dado
 * existente é a concessão da capability `deadline:confirm` ao perfil `lawyer` (decisão D-013, ampliação de privilégio
 * autorizada); ela depende de o dono da migration ignorar RLS, como nas migrations anteriores (superuser/BYPASSRLS).
 *
 * Privilégios: `juridico_worker` NÃO recebe grant algum (o módulo não tem worker). `juridico_app` lê/insere/atualiza
 * `process_deadlines` e só lê/insere `process_deadline_revisions`; não há DELETE (retenção pendente de decisão de LGPD).
 *
 * Minimização: NENHUMA coluna guarda o teor da publicação, trecho, partes ou advogados; só hash do teor normalizado,
 * motivos de revisão e o resultado do motor (datas e fundamentos).
 */
export const PRAZOS_MIGRATION_SQL = `
CREATE TABLE process_deadlines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  publication_ref TEXT NOT NULL CHECK (char_length(publication_ref) BETWEEN 1 AND 64),
  process_number TEXT NOT NULL CHECK (process_number ~ '^[0-9]{1,25}$'),
  rule_id TEXT NOT NULL CHECK (char_length(rule_id) BETWEEN 1 AND 80),
  origin TEXT NOT NULL CHECK (origin IN ('EXTRACTED', 'HUMAN_MANUAL')),
  candidate_status TEXT CHECK (candidate_status IN ('POTENTIAL', 'EXPLICIT_DURATION', 'REQUIRES_REVIEW', 'UNSUPPORTED_RULE')),
  status TEXT NOT NULL DEFAULT 'PENDING_REVIEW'
    CHECK (status IN ('SUGGESTED', 'PENDING_REVIEW', 'CONFIRMED', 'CORRECTED', 'DISMISSED', 'CANCELLED')),
  availability_date DATE,
  communication_type TEXT CHECK (communication_type IS NULL OR char_length(communication_type) <= 80),
  text_sha256 TEXT CHECK (text_sha256 IS NULL OR text_sha256 ~ '^[0-9a-f]{64}$'),
  extractor_version TEXT,
  review_reasons TEXT[] NOT NULL DEFAULT '{}',
  -- Cálculo do sistema (SUGESTÃO, nunca prazo fatal definitivo)
  calc_validation_status TEXT CHECK (calc_validation_status IN ('SUGGESTED', 'REQUIRES_REVIEW', 'UNSUPPORTED_RULE', 'CALENDAR_GAP')),
  suggested_due_date DATE,
  calc JSONB,
  calc_version TEXT,
  calendar_version TEXT,
  -- Vencimento ADOTADO pelo advogado (só existe após decisão humana)
  due_date DATE,
  due_date_source TEXT CHECK (due_date_source IN ('SYSTEM_CALCULATED', 'HUMAN_MANUAL')),
  decided_by UUID,
  decided_at TIMESTAMPTZ,
  decision_basis TEXT CHECK (decision_basis IS NULL OR char_length(decision_basis) BETWEEN 10 AND 2000),
  needs_review BOOLEAN NOT NULL DEFAULT false,
  needs_review_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  -- Idempotência: uma linha por publicação, processo e regra aplicável.
  UNIQUE (tenant_id, publication_ref, process_number, rule_id),
  FOREIGN KEY (decided_by, tenant_id) REFERENCES users (id, tenant_id),
  -- CONFIRMED/CORRECTED exigem decisão humana completa (quem, quando, fundamento, origem do vencimento).
  CHECK (status NOT IN ('CONFIRMED', 'CORRECTED')
         OR (due_date IS NOT NULL AND due_date_source IS NOT NULL AND decided_by IS NOT NULL AND decided_at IS NOT NULL AND decision_basis IS NOT NULL)),
  -- CONFIRMED = o advogado aceitou o cálculo do sistema, que precisa estar SEM pendência.
  CHECK (status <> 'CONFIRMED' OR (due_date_source = 'SYSTEM_CALCULATED' AND calc_validation_status = 'SUGGESTED' AND due_date = suggested_due_date)),
  -- CORRECTED = vencimento informado pelo advogado (correção ou registro manual): nunca "validado pelo sistema".
  CHECK (status <> 'CORRECTED' OR due_date_source = 'HUMAN_MANUAL'),
  CHECK (origin <> 'HUMAN_MANUAL' OR candidate_status IS NULL)
);

CREATE INDEX process_deadlines_due_idx ON process_deadlines (tenant_id, status, (COALESCE(due_date, suggested_due_date)));
CREATE INDEX process_deadlines_process_idx ON process_deadlines (tenant_id, process_number);

CREATE TABLE process_deadline_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  deadline_id UUID NOT NULL,
  revision_no INT NOT NULL CHECK (revision_no >= 1),
  action TEXT NOT NULL CHECK (action IN ('SUGGESTED', 'RECALCULATED', 'FLAGGED_FOR_REVIEW', 'CONFIRMED', 'CORRECTED', 'MANUAL_REGISTERED', 'DISMISSED', 'CANCELLED')),
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('HUMAN', 'SYSTEM')),
  actor_user_id UUID,
  from_status TEXT,
  to_status TEXT NOT NULL,
  due_date DATE,
  previous_due_date DATE,
  justification TEXT CHECK (justification IS NULL OR char_length(justification) <= 2000),
  calc_version TEXT,
  calendar_version TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (deadline_id, revision_no),
  FOREIGN KEY (deadline_id, tenant_id) REFERENCES process_deadlines (id, tenant_id),
  FOREIGN KEY (actor_user_id, tenant_id) REFERENCES users (id, tenant_id),
  CHECK (actor_kind = 'SYSTEM' OR actor_user_id IS NOT NULL)
);

ALTER TABLE process_deadlines ENABLE ROW LEVEL SECURITY;
ALTER TABLE process_deadlines FORCE ROW LEVEL SECURITY;
CREATE POLICY process_deadlines_isolation ON process_deadlines
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE process_deadline_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE process_deadline_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY process_deadline_revisions_isolation ON process_deadline_revisions
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON process_deadlines TO juridico_app;
GRANT SELECT, INSERT ON process_deadline_revisions TO juridico_app;

-- Revisões são append-only para todos, inclusive o dono.
CREATE OR REPLACE FUNCTION app_private.deadline_revisions_append_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'process_deadline_revisions é append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER process_deadline_revisions_immutable
  BEFORE UPDATE OR DELETE ON process_deadline_revisions
  FOR EACH ROW EXECUTE FUNCTION app_private.deadline_revisions_append_only();

-- Proteção contra alteração silenciosa: identidade imutável, transições válidas, estados finais congelados e
-- decisão humana (vencimento adotado, quem, quando, fundamento) imutável enquanto o estado não muda.
CREATE OR REPLACE FUNCTION app_private.process_deadlines_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER process_deadlines_guard_trg
  BEFORE UPDATE ON process_deadlines
  FOR EACH ROW EXECUTE FUNCTION app_private.process_deadlines_guard();

-- D-013: somente o advogado confirma, corrige ou descarta prazos. Aditivo: não remove nem altera outras capabilities.
-- A concessão atravessa tenants, então exige um dono que ignore RLS (superuser ou BYPASSRLS). Com outro dono, as consultas
-- sob FORCE RLS não enxergam linha alguma e o INSERT viraria um no-op SILENCIOSO: nesse caso o passo é pulado com WARNING
-- (nenhum privilégio é concedido; falha segura) e deve ser executado por um papel privilegiado (D-013).
DO $$
DECLARE
  v_can_bypass BOOLEAN;
BEGIN
  SELECT rolsuper OR rolbypassrls INTO v_can_bypass FROM pg_roles WHERE rolname = current_user;
  IF COALESCE(v_can_bypass, false) THEN
    INSERT INTO profile_capabilities (profile_id, capability)
    SELECT id, 'deadline:confirm' FROM access_profiles WHERE code = 'lawyer'
    ON CONFLICT DO NOTHING;
  ELSE
    RAISE WARNING 'prazos: dono % nao ignora RLS; a concessao de deadline:confirm ao perfil lawyer NAO foi aplicada (execute-a com papel privilegiado)', current_user;
  END IF;
END
$$;

-- Retenção PENDENTE de decisão (LGPD): estas colunas guardam texto livre do advogado. Sem prazo definido, sem exclusão
-- automática e sem grant de DELETE; a trilha é append-only (qualquer expurgo exige decisão documentada).
COMMENT ON COLUMN process_deadlines.decision_basis IS 'Texto livre do advogado. Retencao e eliminacao pendentes de decisao (LGPD). Nunca vai para auditoria nem logs.';
COMMENT ON COLUMN process_deadline_revisions.justification IS 'Texto livre do advogado. Retencao e eliminacao pendentes de decisao (LGPD). Nunca vai para auditoria nem logs.';
`;
