import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { checksumOf, pendingCount, runMigrations } from "../src/database/migrator";
import { MIGRATIONS } from "../src/database/migrations";
import { ids, seedSyntheticTenants } from "./fixtures";

/**
 * Compatibilidade da migration de vínculos com um ambiente EXISTENTE (um pipeline que aplique migrations automaticamente):
 * as migrations anteriores (incluindo a de análise processual) já aplicadas e dados legados em `process_deadlines`. A migration nova precisa ser estritamente
 * aditiva, não conceder capability alguma, não alterar dados existentes e permitir que a versão anterior do código continue
 * escrevendo durante o rollout. Só Postgres descartável.
 */
describe("migration de vínculos sobre um ambiente existente", () => {
  let db: ScratchDb;
  let owner: pg.Client;
  const NEW_ID = "20261118130000-prazos-vinculos";
  const LATER = MIGRATIONS.slice(MIGRATIONS.findIndex((x) => x.id === NEW_ID)).map((m) => m.id);
  const grantsSnapshot = async () => JSON.stringify((await owner.query(`SELECT profile_id, capability FROM profile_capabilities ORDER BY 1, 2`)).rows);

  beforeAll(async () => {
    db = await startScratchPostgres();
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    // Ambiente "anterior": só as migrations já existentes, com o controle de versão do migrator
    await owner.query(`CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    // "Ambiente anterior" = só as migrations ANTERIORES à de vínculos (as posteriores, como auth e automação, ainda não existiam)
    for (const m of MIGRATIONS.slice(0, MIGRATIONS.findIndex((x) => x.id === NEW_ID))) {
      await owner.query(m.sql);
      await owner.query(`INSERT INTO schema_migrations (id, checksum) VALUES ($1,$2)`, [m.id, checksumOf(m.sql)]);
    }
    await seedSyntheticTenants(db.ownerUrl);
    // dado legado, escrito pelo código anterior (sem nenhuma coluna nova)
    await owner.query(
      `INSERT INTO process_deadlines (tenant_id, publication_ref, process_number, rule_id, origin, candidate_status, status, availability_date, calc_validation_status, suggested_due_date)
       VALUES ($1,'legado-1','00000000000000000001','DURACAO_EXPLICITA_DIAS','EXTRACTED','EXPLICIT_DURATION','SUGGESTED','2026-02-02','SUGGESTED','2026-02-10')`,
      [ids.tenantA],
    );
  }, 180_000);

  afterAll(async () => {
    await owner?.end();
    await db?.stop();
  });

  it("estava pendente exatamente a migration nova; aplicá-la é aditivo, atômico e idempotente (segunda execução não faz nada)", async () => {
    expect(await pendingCount(db.ownerUrl)).toBe(LATER.length);
    const before = await grantsSnapshot();
    const r = await runMigrations(db.ownerUrl);
    expect(r.applied).toEqual(LATER); // a de vínculos primeiro, depois as posteriores, em ordem
    expect(await pendingCount(db.ownerUrl)).toBe(0);
    expect((await runMigrations(db.ownerUrl)).applied).toEqual([]);
    expect(await grantsSnapshot()).toBe(before); // nenhuma capability foi concedida, removida ou alterada
    expect((await owner.query(`SELECT 1 FROM profile_capabilities WHERE capability='representation:manage'`)).rowCount).toBe(0);
  });

  it("os dados legados continuam intactos e válidos (colunas novas nulas; o CHECK de SUGGESTED só vale para linhas com classe de destinatário)", async () => {
    const r = (await owner.query(`SELECT status, suggested_due_date::text AS due, recipient_class, recipient_evidence, act_kind, notices FROM process_deadlines WHERE publication_ref='legado-1'`)).rows[0];
    expect(r).toEqual({ status: "SUGGESTED", due: "2026-02-10", recipient_class: null, recipient_evidence: null, act_kind: null, notices: null });
  });

  it("a versão anterior do código continua funcionando durante o rollout: insere e atualiza sem conhecer as colunas novas", async () => {
    await owner.query(
      `INSERT INTO process_deadlines (tenant_id, publication_ref, process_number, rule_id, origin, candidate_status, status, availability_date)
       VALUES ($1,'legado-2','00000000000000000002','R','EXTRACTED','POTENTIAL','PENDING_REVIEW','2026-02-02')`,
      [ids.tenantA],
    );
    await owner.query(`UPDATE process_deadlines SET needs_review=true, needs_review_reason='X' WHERE publication_ref='legado-2'`);
    expect((await owner.query(`SELECT count(*)::int AS n FROM process_deadlines`)).rows[0].n).toBe(2);
  });

  it("as tabelas novas nascem vazias, com RLS forçada e sem DELETE para a aplicação nem acesso para o worker; nenhuma tabela existente foi removida", async () => {
    for (const t of ["monitored_advocates", "process_representations", "deadline_expectations"]) {
      expect((await owner.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, t).toBe(0);
      const rls = (await owner.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname=$1`, [t])).rows[0];
      expect(rls, t).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
      const priv = (await owner.query(`SELECT grantee, privilege_type FROM information_schema.role_table_grants WHERE table_name=$1 AND grantee IN ('juridico_app','juridico_worker') ORDER BY 1,2`, [t])).rows;
      expect(priv.map((p) => `${p.grantee}:${p.privilege_type}`), t).toEqual(["juridico_app:INSERT", "juridico_app:SELECT", "juridico_app:UPDATE"]);
    }
    for (const t of ["tenants", "users", "access_profiles", "profile_capabilities", "audit_events", "outbox_events", "collection_runs", "tracked_processes", "process_deadlines", "process_deadline_revisions"]) {
      expect((await owner.query(`SELECT to_regclass($1) AS r`, [t])).rows[0].r, t).not.toBeNull();
    }
  });

  it("a migration não contém DROP, TRUNCATE, DELETE, concessão de capability nem SECURITY DEFINER (estritamente aditiva)", () => {
    const sql = MIGRATIONS.find((m) => m.id === NEW_ID)!.sql;
    expect(sql).not.toMatch(/\bDROP\s+(TABLE|COLUMN|FUNCTION|POLICY|TRIGGER|CONSTRAINT)\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(sql).not.toMatch(/profile_capabilities/i);
    expect(sql).not.toMatch(/SECURITY\s+DEFINER/i);
    expect(sql).not.toMatch(/ALTER\s+TABLE\s+(?!process_deadlines\b)\w+\s+(DROP|ALTER\s+COLUMN)/i);
    // a única alteração de tabela existente é ADD COLUMN/ADD CONSTRAINT em process_deadlines
    // o terminador é o ";" no fim da linha: um ";" dentro de comentário SQL não encerra o trecho verificado
    expect(sql.match(/ALTER\s+TABLE\s+process_deadlines[\s\S]*?;\s*$/im)![0]).not.toMatch(/\bDROP\b|\bALTER\s+COLUMN\b|\bRENAME\b/i);
  });
});
