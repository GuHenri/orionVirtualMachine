/**
 * Prazos — vínculos, destinatário, avisos e expectativas condicionadas (D-021 a D-025). Migration ADITIVA: não altera funções
 * SECURITY DEFINER, autenticação, coleta nem dados existentes, e NÃO concede a capability `representation:manage` a nenhum perfil.
 *
 * Minimização: nenhuma coluna guarda OAB (só HMAC + 3 últimos caracteres), nome, teor ou trecho; o número do processo fica sob
 * RLS como em `process_deadlines`. Declarações humanas (`process_representations`) NÃO são fatos comprovados: `origin` é sempre
 * HUMAN e `proves_habilitation` é sempre false (CHECK).
 *
 * Ciclo de vida: sem DELETE para o papel da aplicação. Vínculos são desativados/substituídos/retirados (histórico preservado).
 * A eliminação definitiva e os prazos de retenção estão BLOQUEADOS até decisão de LGPD: nenhuma rotina de exclusão foi criada.
 */
export const PRAZOS_LINKS_MIGRATION_SQL = `
CREATE TABLE monitored_advocates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  uf CHAR(2) NOT NULL CHECK (uf ~ '^[A-Z]{2}$'),
  identity_hmac TEXT NOT NULL CHECK (identity_hmac ~ '^[0-9a-f]{64}$'),
  key_id TEXT NOT NULL CHECK (key_id ~ '^[A-Za-z0-9_-]{1,32}$'),
  canon_version SMALLINT NOT NULL DEFAULT 1,
  oab_hint TEXT NOT NULL CHECK (char_length(oab_hint) BETWEEN 1 AND 3),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
  origin TEXT NOT NULL DEFAULT 'HUMAN' CHECK (origin = 'HUMAN'),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deactivated_by UUID,
  deactivated_at TIMESTAMPTZ,
  deactivation_reason TEXT CHECK (deactivation_reason IS NULL OR deactivation_reason IN ('SUBSTITUIDO', 'CADASTRO_INCORRETO', 'NAO_MONITORADO_MAIS')),
  rekeyed_at TIMESTAMPTZ,
  UNIQUE (id, tenant_id),
  FOREIGN KEY (created_by, tenant_id) REFERENCES users (id, tenant_id),
  FOREIGN KEY (deactivated_by, tenant_id) REFERENCES users (id, tenant_id),
  CHECK ((status = 'INACTIVE') = (deactivated_at IS NOT NULL AND deactivated_by IS NOT NULL AND deactivation_reason IS NOT NULL))
);
CREATE UNIQUE INDEX monitored_advocates_active_uq ON monitored_advocates (tenant_id, uf, identity_hmac) WHERE status = 'ACTIVE';
CREATE INDEX monitored_advocates_tenant_idx ON monitored_advocates (tenant_id, status);

CREATE TABLE process_representations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  process_number TEXT NOT NULL CHECK (process_number ~ '^[0-9]{1,25}$'),
  advocate_id UUID NOT NULL,
  pole TEXT NOT NULL CHECK (pole IN ('ATIVO', 'PASSIVO', 'TERCEIRO')),
  -- Declaração humana: NÃO comprova habilitação nem representação nos autos e NÃO concede acesso a nada.
  origin TEXT NOT NULL DEFAULT 'HUMAN' CHECK (origin = 'HUMAN'),
  proves_habilitation BOOLEAN NOT NULL DEFAULT false CHECK (proves_habilitation = false),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUPERSEDED', 'WITHDRAWN')),
  supersedes_id UUID,
  declared_by UUID NOT NULL,
  declared_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_by UUID,
  ended_at TIMESTAMPTZ,
  end_reason TEXT CHECK (end_reason IS NULL OR end_reason IN ('CORRIGIDO', 'DECLARACAO_INCORRETA', 'REPRESENTACAO_ENCERRADA', 'ADVOGADO_DESATIVADO')),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (advocate_id, tenant_id) REFERENCES monitored_advocates (id, tenant_id),
  FOREIGN KEY (supersedes_id, tenant_id) REFERENCES process_representations (id, tenant_id),
  FOREIGN KEY (declared_by, tenant_id) REFERENCES users (id, tenant_id),
  FOREIGN KEY (ended_by, tenant_id) REFERENCES users (id, tenant_id),
  CHECK ((status = 'ACTIVE') = (ended_at IS NULL AND end_reason IS NULL))
);
CREATE UNIQUE INDEX process_representations_active_uq ON process_representations (tenant_id, process_number, advocate_id) WHERE status = 'ACTIVE';
CREATE INDEX process_representations_process_idx ON process_representations (tenant_id, process_number);

ALTER TABLE process_deadlines
  ADD COLUMN act_kind TEXT,
  ADD COLUMN recipient_class TEXT CHECK (recipient_class IS NULL OR recipient_class IN ('CONFIRMED', 'PROBABLE', 'UNIDENTIFIED', 'THIRD_PARTY', 'CONFLICTING')),
  -- Só enums e booleanos (nunca nomes, OAB ou teor).
  ADD COLUMN recipient_evidence JSONB,
  ADD COLUMN rule_catalog_version TEXT,
  -- Avisos informativos do catálogo (janela potencial condicionada; NUNCA vencimento, nunca entra em alertas).
  ADD COLUMN notices JSONB,
  -- SUGGESTED exige destinatário com evidências consistentes (CONFIRMED).
  ADD CONSTRAINT process_deadlines_suggested_needs_recipient CHECK (status <> 'SUGGESTED' OR origin = 'HUMAN_MANUAL' OR recipient_class = 'CONFIRMED' OR recipient_class IS NULL);

CREATE TABLE deadline_expectations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  deadline_id UUID NOT NULL,
  process_number TEXT NOT NULL CHECK (process_number ~ '^[0-9]{1,25}$'),
  condition_kind TEXT NOT NULL CHECK (condition_kind IN ('CALCULO_APRESENTADO', 'JUNTADA_DOCUMENTO', 'MANIFESTACAO_OUTRA_PARTE', 'PERICIA_REALIZADA', 'INTIMACAO_ESPECIFICA', 'CIENCIA_EFETIVA', 'OUTRO')),
  expected_marco TEXT NOT NULL CHECK (expected_marco IN ('INTIMACAO_SUBSEQUENTE', 'DATA_DO_EVENTO', 'NAO_DETERMINADO')),
  status TEXT NOT NULL DEFAULT 'WAITING_EVENT' CHECK (status IN ('WAITING_EVENT', 'EVENT_PROPOSED', 'EVENT_CONFIRMED', 'EXPIRED', 'DISMISSED')),
  evidence_kind TEXT CHECK (evidence_kind IS NULL OR evidence_kind IN ('DJEN_PUBLICATION', 'DATAJUD_MOVEMENT_INDICATION', 'HUMAN_DECLARED')),
  evidence_ref TEXT CHECK (evidence_ref IS NULL OR char_length(evidence_ref) BETWEEN 1 AND 120),
  event_date DATE,
  -- Tipo do evento que o marco representa. "Cálculo apresentado" é a CONDIÇÃO; o MARCO que inicia a contagem, quando o texto manda
  -- intimar depois, é a INTIMAÇÃO POSTERIOR realizada. Condição e marco são eventos distintos e independentes.
  marco_event_kind TEXT CHECK (marco_event_kind IS NULL OR marco_event_kind IN ('INTIMACAO_POSTERIOR', 'DATA_DO_EVENTO')),
  confirmed_by UUID,
  confirmed_at TIMESTAMPTZ,
  -- Condição (ex.: cálculo apresentado/juntado): INFORMATIVA. Comprovar a condição NUNCA inicia a contagem nem altera o estado do marco.
  condition_status TEXT NOT NULL DEFAULT 'NOT_VERIFIED' CHECK (condition_status IN ('NOT_VERIFIED', 'EVIDENCE_PROPOSED', 'CONFIRMED_BY_HUMAN')),
  condition_evidence_kind TEXT CHECK (condition_evidence_kind IS NULL OR condition_evidence_kind IN ('DJEN_PUBLICATION', 'DATAJUD_MOVEMENT_INDICATION', 'HUMAN_DECLARED')),
  condition_evidence_ref TEXT CHECK (condition_evidence_ref IS NULL OR char_length(condition_evidence_ref) BETWEEN 1 AND 120),
  condition_date DATE,
  condition_confirmed_by UUID,
  condition_confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, deadline_id),
  FOREIGN KEY (condition_confirmed_by, tenant_id) REFERENCES users (id, tenant_id),
  FOREIGN KEY (deadline_id, tenant_id) REFERENCES process_deadlines (id, tenant_id),
  FOREIGN KEY (confirmed_by, tenant_id) REFERENCES users (id, tenant_id),
  -- Aguardando: o prazo ainda NÃO começou; nenhuma data ou evidência presumida.
  CHECK (status <> 'WAITING_EVENT' OR (event_date IS NULL AND evidence_kind IS NULL AND evidence_ref IS NULL)),
  -- Proposto: exige fonte e referência da evidência; a data só pode vir da evidência.
  CHECK (status <> 'EVENT_PROPOSED' OR (evidence_kind IS NOT NULL AND evidence_ref IS NOT NULL)),
  -- Confirmado: pessoa, data e evidência próprias; movimentação do DataJud é só indício e nunca é o marco.
  CHECK (status <> 'EVENT_CONFIRMED' OR (confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL AND event_date IS NOT NULL AND evidence_ref IS NOT NULL
         AND evidence_kind IN ('DJEN_PUBLICATION', 'HUMAN_DECLARED'))),
  -- Marco: só existe quando proposto/confirmado e precisa ser do tipo esperado (intimação posterior x data do evento).
  CHECK ((status IN ('EVENT_PROPOSED', 'EVENT_CONFIRMED')) = (marco_event_kind IS NOT NULL)),
  CHECK (expected_marco <> 'INTIMACAO_SUBSEQUENTE' OR marco_event_kind IS NULL OR marco_event_kind = 'INTIMACAO_POSTERIOR'),
  CHECK (expected_marco <> 'DATA_DO_EVENTO' OR marco_event_kind IS NULL OR marco_event_kind = 'DATA_DO_EVENTO'),
  -- Condição: NOT_VERIFIED sem dados; proposta com fonte e referência; confirmada por pessoa, com data e evidência.
  CHECK (condition_status <> 'NOT_VERIFIED' OR (condition_evidence_kind IS NULL AND condition_evidence_ref IS NULL AND condition_date IS NULL AND condition_confirmed_by IS NULL)),
  CHECK (condition_status <> 'EVIDENCE_PROPOSED' OR (condition_evidence_kind IS NOT NULL AND condition_evidence_ref IS NOT NULL)),
  CHECK (condition_status <> 'CONFIRMED_BY_HUMAN' OR (condition_confirmed_by IS NOT NULL AND condition_confirmed_at IS NOT NULL AND condition_date IS NOT NULL AND condition_evidence_ref IS NOT NULL
         AND condition_evidence_kind IN ('DJEN_PUBLICATION', 'HUMAN_DECLARED')))
);
CREATE INDEX deadline_expectations_process_idx ON deadline_expectations (tenant_id, process_number);

ALTER TABLE monitored_advocates ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitored_advocates FORCE ROW LEVEL SECURITY;
CREATE POLICY monitored_advocates_isolation ON monitored_advocates
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE process_representations ENABLE ROW LEVEL SECURITY;
ALTER TABLE process_representations FORCE ROW LEVEL SECURITY;
CREATE POLICY process_representations_isolation ON process_representations
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE deadline_expectations ENABLE ROW LEVEL SECURITY;
ALTER TABLE deadline_expectations FORCE ROW LEVEL SECURITY;
CREATE POLICY deadline_expectations_isolation ON deadline_expectations
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- Papel da aplicação apenas; SEM DELETE (retenção/eliminação pendentes de decisão de LGPD) e sem nenhum grant ao worker.
GRANT SELECT, INSERT, UPDATE ON monitored_advocates, process_representations, deadline_expectations TO juridico_app;

-- Advogado: identidade imutável; só podem mudar a desativação (ACTIVE -> INACTIVE, final) e o re-chaveamento (chave/HMAC) enquanto ativo.
CREATE OR REPLACE FUNCTION app_private.monitored_advocates_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER monitored_advocates_guard_trg BEFORE UPDATE ON monitored_advocates FOR EACH ROW EXECUTE FUNCTION app_private.monitored_advocates_guard();

-- Vínculo: nada muda além do encerramento (ACTIVE -> SUPERSEDED/WITHDRAWN, final). Correção = nova linha que substitui a anterior.
CREATE OR REPLACE FUNCTION app_private.process_representations_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER process_representations_guard_trg BEFORE UPDATE ON process_representations FOR EACH ROW EXECUTE FUNCTION app_private.process_representations_guard();

-- Expectativa: identidade imutável e transições válidas (espelha packages/domain/src/prazos/expectations.ts).
CREATE OR REPLACE FUNCTION app_private.deadline_expectations_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER deadline_expectations_guard_trg BEFORE UPDATE ON deadline_expectations FOR EACH ROW EXECUTE FUNCTION app_private.deadline_expectations_guard();

COMMENT ON TABLE monitored_advocates IS 'Identidade por HMAC (sem OAB). Retenção e eliminação definitiva pendentes de decisão de LGPD; sem DELETE.';
COMMENT ON TABLE process_representations IS 'Declaração humana de polo: NÃO comprova habilitação nem concede acesso. Retenção pendente de decisão de LGPD; sem DELETE.';
COMMENT ON COLUMN process_deadlines.recipient_evidence IS 'Somente enums e booleanos; nunca nomes, OAB ou teor.';
`;
