/**
 * Prazos — automação "cadastro da OAB → consulta → sugestões de prazo". Migration ADITIVA: não altera tabelas, funções, auth, coleta
 * nem dados existentes. Guarda só o ANDAMENTO de cada execução (estado e contadores).
 *
 * Minimização: nenhuma coluna guarda OAB, número de processo, nome ou teor; a OAB existe apenas em memória durante a execução.
 * Sem DELETE para o papel da aplicação e sem nenhum grant ao worker (retenção pendente de decisão de LGPD).
 */
export const PRAZOS_AUTOMATION_MIGRATION_SQL = `
CREATE TABLE deadline_automation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  requested_by UUID NOT NULL,
  uf CHAR(2) NOT NULL CHECK (uf ~ '^[A-Z]{2}$'),
  status TEXT NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'INTERRUPTED')),
  stage TEXT NOT NULL DEFAULT 'DISCOVERY' CHECK (stage IN ('DISCOVERY', 'ANALYSIS', 'DONE')),
  processes_found INTEGER NOT NULL DEFAULT 0 CHECK (processes_found >= 0),
  processes_done INTEGER NOT NULL DEFAULT 0 CHECK (processes_done >= 0),
  publications_read INTEGER NOT NULL DEFAULT 0 CHECK (publications_read >= 0),
  deadlines_created INTEGER NOT NULL DEFAULT 0 CHECK (deadlines_created >= 0),
  not_persisted INTEGER NOT NULL DEFAULT 0 CHECK (not_persisted >= 0),
  sigilo_unverified INTEGER NOT NULL DEFAULT 0 CHECK (sigilo_unverified >= 0),
  failure_code TEXT CHECK (failure_code IS NULL OR failure_code ~ '^[A-Z_]{1,40}$'),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  UNIQUE (id, tenant_id),
  FOREIGN KEY (requested_by, tenant_id) REFERENCES users (id, tenant_id),
  CHECK ((status = 'RUNNING') = (finished_at IS NULL))
);
-- No máximo uma execução em andamento por escritório.
CREATE UNIQUE INDEX deadline_automation_runs_running_uq ON deadline_automation_runs (tenant_id) WHERE status = 'RUNNING';
CREATE INDEX deadline_automation_runs_tenant_idx ON deadline_automation_runs (tenant_id, started_at DESC);

ALTER TABLE deadline_automation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE deadline_automation_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY deadline_automation_runs_isolation ON deadline_automation_runs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON deadline_automation_runs TO juridico_app;

COMMENT ON TABLE deadline_automation_runs IS 'Andamento da automação OAB -> prazos. Sem OAB, sem número de processo, sem teor. Sem DELETE (retenção pendente de LGPD).';
`;
