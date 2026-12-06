/**
 * Módulo de Análise Processual Assistida por IA (RF07, EAP 1.5.6/1.5.7, ADR 013): persistência do artefato de análise e
 * da trilha de revisão humana. Migration exclusivamente ADITIVA: nenhuma tabela, coluna, policy ou grant existente é
 * alterada. A única escrita em dado existente é a concessão de `ai:approve` ao perfil `lawyer` (aprovar/publicar é ato do
 * advogado, ADR 005), com a mesma ressalva de dono-com-BYPASSRLS das migrations anteriores (falha segura com WARNING).
 *
 * Privilégios: `juridico_worker` NÃO recebe grant. `juridico_app` lê/insere/atualiza `process_analyses` e só lê/insere
 * `process_analysis_reviews`; NÃO há DELETE (retenção pendente de decisão de LGPD).
 *
 * Minimização (D-015/D-018): NENHUMA coluna guarda o teor da publicação, o prompt, a resposta bruta do modelo ou a chave.
 * Guarda-se apenas o resultado JÁ VALIDADO (resumo/citações por referência), o hash do insumo normalizado, `model_id` e
 * `prompt_version`.
 */
export const ANALISE_MIGRATION_SQL = `
CREATE TABLE process_analyses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  process_number TEXT NOT NULL CHECK (process_number ~ '^[0-9]{1,25}$'),
  status TEXT NOT NULL CHECK (status IN ('SOURCE_INCOMPLETE', 'REVIEW_REQUIRED', 'APPROVED', 'REJECTED', 'PUBLISHED', 'SUPERSEDED')),
  confidentiality TEXT NOT NULL CHECK (confidentiality IN ('PUBLIC', 'UNKNOWN')),
  input_sha256 TEXT NOT NULL CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
  model_id TEXT NOT NULL CHECK (char_length(model_id) BETWEEN 1 AND 80),
  prompt_version TEXT NOT NULL CHECK (char_length(prompt_version) BETWEEN 1 AND 80),
  result JSONB NOT NULL,
  provisional_deadlines JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID NOT NULL,
  decided_by UUID,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (created_by, tenant_id) REFERENCES users (id, tenant_id),
  FOREIGN KEY (decided_by, tenant_id) REFERENCES users (id, tenant_id),
  -- APPROVED/REJECTED/PUBLISHED exigem decisão humana registrada (quem e quando).
  CHECK (status NOT IN ('APPROVED', 'REJECTED', 'PUBLISHED') OR (decided_by IS NOT NULL AND decided_at IS NOT NULL))
);

CREATE INDEX process_analyses_process_idx ON process_analyses (tenant_id, process_number, created_at DESC);

CREATE TABLE process_analysis_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  analysis_id UUID NOT NULL,
  revision_no INT NOT NULL CHECK (revision_no >= 1),
  action TEXT NOT NULL CHECK (action IN ('GENERATED', 'SOURCE_INCOMPLETE', 'APPROVED', 'REJECTED', 'PUBLISHED')),
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('HUMAN', 'SYSTEM')),
  actor_user_id UUID,
  from_status TEXT,
  to_status TEXT NOT NULL,
  justification TEXT CHECK (justification IS NULL OR char_length(justification) <= 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (analysis_id, revision_no),
  FOREIGN KEY (analysis_id, tenant_id) REFERENCES process_analyses (id, tenant_id),
  FOREIGN KEY (actor_user_id, tenant_id) REFERENCES users (id, tenant_id),
  -- Apenas a decisão humana muda o estado para aprovado/rejeitado/publicado.
  CHECK (action NOT IN ('APPROVED', 'REJECTED', 'PUBLISHED') OR (actor_kind = 'HUMAN' AND actor_user_id IS NOT NULL))
);

ALTER TABLE process_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE process_analyses FORCE ROW LEVEL SECURITY;
CREATE POLICY process_analyses_isolation ON process_analyses
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE process_analysis_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE process_analysis_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY process_analysis_reviews_isolation ON process_analysis_reviews
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON process_analyses TO juridico_app;
GRANT SELECT, INSERT ON process_analysis_reviews TO juridico_app;

-- Trilha de revisão append-only para todos, inclusive o dono.
CREATE OR REPLACE FUNCTION app_private.analysis_reviews_append_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'process_analysis_reviews é append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER process_analysis_reviews_immutable
  BEFORE UPDATE OR DELETE ON process_analysis_reviews
  FOR EACH ROW EXECUTE FUNCTION app_private.analysis_reviews_append_only();

-- Guarda do artefato: identidade e conteúdo gerado são imutáveis (o resultado validado nunca é reescrito), transições
-- seguem a máquina de estados AIArtifact (ADR 005) e estados terminais ficam congelados.
CREATE OR REPLACE FUNCTION app_private.process_analyses_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.process_number IS DISTINCT FROM OLD.process_number
     OR NEW.input_sha256 IS DISTINCT FROM OLD.input_sha256 OR NEW.model_id IS DISTINCT FROM OLD.model_id
     OR NEW.prompt_version IS DISTINCT FROM OLD.prompt_version OR NEW.result IS DISTINCT FROM OLD.result
     OR NEW.provisional_deadlines IS DISTINCT FROM OLD.provisional_deadlines OR NEW.confidentiality IS DISTINCT FROM OLD.confidentiality
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'identidade e conteudo da analise sao imutaveis' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status = 'SUPERSEDED' THEN
    RAISE EXCEPTION 'analise SUPERSEDED e final' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'SOURCE_INCOMPLETE' AND NEW.status IN ('REJECTED'))
    OR (OLD.status = 'REVIEW_REQUIRED' AND NEW.status IN ('APPROVED', 'REJECTED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('PUBLISHED', 'SUPERSEDED'))
    OR (OLD.status = 'REJECTED' AND NEW.status IN ('SUPERSEDED'))
    OR (OLD.status = 'PUBLISHED' AND NEW.status IN ('SUPERSEDED'))) THEN
    RAISE EXCEPTION 'transicao de analise % -> % nao permitida', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER process_analyses_guard_trg
  BEFORE UPDATE ON process_analyses
  FOR EACH ROW EXECUTE FUNCTION app_private.process_analyses_guard();

-- ADR 005: somente o advogado aprova e publica uma análise. Aditivo: não remove nem altera outras capabilities.
-- A concessão atravessa tenants, então exige dono que ignore RLS (superuser ou BYPASSRLS); caso contrário o INSERT sob FORCE
-- RLS seria um no-op silencioso, então o passo é pulado com WARNING (nenhum privilégio concedido; falha segura).
DO $$
DECLARE
  v_can_bypass BOOLEAN;
BEGIN
  SELECT rolsuper OR rolbypassrls INTO v_can_bypass FROM pg_roles WHERE rolname = current_user;
  IF COALESCE(v_can_bypass, false) THEN
    INSERT INTO profile_capabilities (profile_id, capability)
    SELECT id, 'ai:approve' FROM access_profiles WHERE code = 'lawyer'
    ON CONFLICT DO NOTHING;
  ELSE
    RAISE WARNING 'analise: dono % nao ignora RLS; a concessao de ai:approve ao perfil lawyer NAO foi aplicada (execute-a com papel privilegiado)', current_user;
  END IF;
END
$$;

-- Retenção PENDENTE de decisão (LGPD): "result" contém resumo derivado e a justificativa é texto livre do advogado.
-- Sem prazo definido, sem exclusão automática e sem grant de DELETE; a trilha é append-only.
COMMENT ON COLUMN process_analyses.result IS 'Resultado validado (resumo derivado, citacoes por refId). Nunca guarda o teor bruto. Retencao pendente de decisao (LGPD).';
COMMENT ON COLUMN process_analysis_reviews.justification IS 'Texto livre do advogado. Retencao e eliminacao pendentes de decisao (LGPD). Nunca vai para auditoria nem logs.';
`;
