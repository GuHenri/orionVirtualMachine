/**
 * Análise com IA: consumo de tokens por análise (Decision Support, D-039). Migration ADITIVA: só acrescenta a coluna `usage`
 * em `process_analyses` e a inclui na guarda de imutabilidade (o consumo de uma geração nunca é reescrito).
 *
 * Minimização: `usage` guarda SÓ contagens numéricas informadas pelo provedor (entrada, saída, raciocínio, total), nunca
 * prompt, teor ou resposta. Nula em análises antigas, em `SOURCE_INCOMPLETE` sem chamada ao provedor e quando o provedor não
 * informa. É a base das cotas diárias por escritório (soma do dia), sem tabela nova.
 */
export const ANALISE_CONSUMO_MIGRATION_SQL = `
ALTER TABLE process_analyses
  ADD COLUMN usage JSONB CHECK (usage IS NULL OR jsonb_typeof(usage) = 'object');

COMMENT ON COLUMN process_analyses.usage IS 'Tokens efetivamente cobrados pelo provedor nesta geracao (so numeros: input, output, thinking, total).';

CREATE INDEX process_analyses_tenant_day_idx ON process_analyses (tenant_id, created_at);

CREATE OR REPLACE FUNCTION app_private.process_analyses_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.process_number IS DISTINCT FROM OLD.process_number
     OR NEW.input_sha256 IS DISTINCT FROM OLD.input_sha256 OR NEW.model_id IS DISTINCT FROM OLD.model_id
     OR NEW.prompt_version IS DISTINCT FROM OLD.prompt_version OR NEW.result IS DISTINCT FROM OLD.result
     OR NEW.provisional_deadlines IS DISTINCT FROM OLD.provisional_deadlines OR NEW.confidentiality IS DISTINCT FROM OLD.confidentiality
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.usage IS DISTINCT FROM OLD.usage THEN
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
`;
