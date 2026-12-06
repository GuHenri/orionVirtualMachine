/**
 * Monitoramento contínuo de processos (DJEN a cada poucos minutos, DataJud a cada algumas horas). Migration ADITIVA: não altera
 * nenhuma tabela, função ou dado existente.
 *
 * - `process_monitoring`: uma linha por escritório com o opt-in e o RELÓGIO de cada fonte. É o que permite ao sistema, ao ser
 *   ligado de novo, comparar a última consulta com o horário atual e recuperar o atraso. Não guarda OAB (a cifra continua só em
 *   `oab_claims`; o monitor a abre em memória a cada rodada).
 * - `monitored_processes`: processos já vistos, com o sigilo conhecido e o relógio do DataJud por processo.
 * - `process_notifications`: aviso de publicação nova. A chave única (escritório, usuário, publicação) é a deduplicação:
 *   duas rodadas, duas instâncias ou uma janela com sobreposição nunca avisam duas vezes. Sem teor da publicação.
 *
 * O laço de fundo roda sem sessão (sem tenant). Para listar os escritórios com monitoramento ligado, `process_monitoring` aceita
 * LEITURA quando `app.system_scope = 'process_monitoring'` (tabela pequena, sem dado sensível); toda escrita e todas as demais
 * tabelas continuam isoladas por `app.tenant_id`. Nenhuma função SECURITY DEFINER nova. Sem DELETE e sem grant ao worker.
 */
export const PROCESS_MONITORING_MIGRATION_SQL = `
CREATE TABLE process_monitoring (
  tenant_id UUID PRIMARY KEY REFERENCES tenants(id),
  enabled_by UUID NOT NULL,
  identity_id UUID NOT NULL REFERENCES identities(id),
  enabled BOOLEAN NOT NULL DEFAULT true,
  enabled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Relógio do DJEN: a TENTATIVA define quando vence a próxima; a ÚLTIMA VARREDURA COMPLETA ancora a janela da consulta.
  djen_last_run_at TIMESTAMPTZ,
  djen_last_ok_at TIMESTAMPTZ,
  djen_claimed_until TIMESTAMPTZ,
  djen_status TEXT CHECK (djen_status IS NULL OR djen_status ~ '^[A-Z_]{1,40}$'),
  datajud_last_run_at TIMESTAMPTZ,
  datajud_status TEXT CHECK (datajud_status IS NULL OR datajud_status ~ '^[A-Z_]{1,40}$'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (enabled_by, tenant_id) REFERENCES users (id, tenant_id)
);

CREATE TABLE monitored_processes (
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  process_number TEXT NOT NULL CHECK (char_length(process_number) BETWEEN 7 AND 40),
  confidentiality TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (confidentiality IN ('PUBLIC', 'RESTRICTED', 'UNKNOWN')),
  last_publication_date DATE,
  datajud_checked_at TIMESTAMPTZ,
  -- Atualização antecipada: publicação nova no DJEN pede nova consulta daquele processo ao DataJud, sem esperar o ciclo.
  datajud_priority BOOLEAN NOT NULL DEFAULT false,
  datajud_claimed_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, process_number)
);
CREATE INDEX monitored_processes_due_idx ON monitored_processes (tenant_id, datajud_priority DESC, datajud_checked_at NULLS FIRST);

CREATE TABLE process_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  user_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('NEW_PUBLICATION')),
  publication_ref TEXT NOT NULL CHECK (char_length(publication_ref) BETWEEN 1 AND 80),
  process_number TEXT NOT NULL CHECK (char_length(process_number) BETWEEN 7 AND 40),
  availability_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at TIMESTAMPTZ,
  UNIQUE (tenant_id, user_id, kind, publication_ref),
  FOREIGN KEY (user_id, tenant_id) REFERENCES users (id, tenant_id)
);
CREATE INDEX process_notifications_user_idx ON process_notifications (tenant_id, user_id, created_at DESC);

ALTER TABLE process_monitoring ENABLE ROW LEVEL SECURITY;
ALTER TABLE process_monitoring FORCE ROW LEVEL SECURITY;
CREATE POLICY process_monitoring_isolation ON process_monitoring
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY process_monitoring_scheduler ON process_monitoring FOR SELECT
  USING (current_setting('app.system_scope', true) = 'process_monitoring');

ALTER TABLE monitored_processes ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitored_processes FORCE ROW LEVEL SECURITY;
CREATE POLICY monitored_processes_isolation ON monitored_processes
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE process_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE process_notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY process_notifications_isolation ON process_notifications
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON process_monitoring, monitored_processes, process_notifications TO juridico_app;

COMMENT ON TABLE process_monitoring IS 'Opt-in e relógio do monitoramento por escritório. Sem OAB: a cifra fica só em oab_claims.';
COMMENT ON TABLE process_notifications IS 'Aviso de publicação nova; a chave única é a deduplicação. Sem teor da publicação. Sem DELETE.';
`;
