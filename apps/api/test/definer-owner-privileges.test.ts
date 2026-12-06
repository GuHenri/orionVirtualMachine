import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { PRAZOS_MIGRATION_SQL } from "../src/database/migrations/prazos-migration";
import { fixtures, ids, seedSyntheticTenants } from "./fixtures";

/**
 * Funções SECURITY DEFINER com dono equivalente ao de produção SEM privilégios especiais: NOSUPERUSER, NOBYPASSRLS,
 * dono das tabelas (sujeito a FORCE RLS) e das funções. Em dev/teste o dono é superuser, o que mascara o problema.
 * Este teste CARACTERIZA o comportamento MEDIDO; não altera nenhuma função existente (autenticação, outbox, coleta).
 *
 * Achado: com dono sem BYPASSRLS as funções existentes devolvem ZERO linhas, em silêncio (sem erro). A alternativa
 * mínima medida abaixo é um dono NOLOGIN, sem SUPERUSER, COM BYPASSRLS. A decisão de mudar o dono é de infraestrutura
 * de produção e NÃO foi tomada aqui (restrição da missão).
 */
describe("funções SECURITY DEFINER e o dono do banco", () => {
  let db: ScratchDb;
  let owner: pg.Client;
  let appPool: pg.Pool;
  let workerPool: pg.Pool;
  const notices: string[] = [];
  const ROLE = "juridico_defowner";

  const login = async () => (await appPool.query(`SELECT user_id FROM app_private.find_login($1,$2)`, [fixtures.tenantA.email, fixtures.tenantA.slug])).rowCount;
  const claimRun = async () => (await workerPool.query(`SELECT 1 FROM app_private.claim_collection_run('w1', 60)`)).rowCount;
  const claimOutbox = async () => (await workerPool.query(`SELECT 1 FROM app_private.claim_outbox('w1', 5, 60)`)).rowCount;
  const probe = async () => ({ login: await login(), claimRun: await claimRun(), claimOutbox: await claimOutbox() });

  /** Recria uma execução e um evento pendentes (o superuser ignora RLS para semear). */
  async function seedPending() {
    await owner.query(`DELETE FROM collection_runs`).catch(() => undefined);
    await owner.query(`DELETE FROM outbox_events`).catch(() => undefined);
  }
  async function insertPending() {
    await owner.query(`INSERT INTO collection_runs (tenant_id, origin, mode, query, query_fingerprint, status, discovery_done) VALUES ($1,'HUMAN','FULL','{}'::jsonb,$2,'QUEUED',false)`, [ids.tenantA, `fp-${Math.random()}`]);
    await owner.query(`INSERT INTO outbox_events (tenant_id, event_type, payload) VALUES ($1,'X','{}'::jsonb)`, [ids.tenantA]);
  }
  /** Executa como o dono sob teste (SET ROLE) numa transação. */
  async function asRole<T>(fn: () => Promise<T>): Promise<T> {
    await owner.query("BEGIN");
    try {
      await owner.query(`SET LOCAL ROLE ${ROLE}`);
      const r = await fn();
      await owner.query("COMMIT");
      return r;
    } catch (e) {
      await owner.query("ROLLBACK");
      throw e;
    }
  }
  const grantBlock = () => {
    const start = PRAZOS_MIGRATION_SQL.indexOf("DO $$\nDECLARE\n  v_can_bypass");
    return PRAZOS_MIGRATION_SQL.slice(start, PRAZOS_MIGRATION_SQL.indexOf("$$;", start + 10) + 3);
  };
  const lawyerGrants = async () => (await owner.query(`SELECT 1 FROM profile_capabilities c JOIN access_profiles p ON p.id=c.profile_id WHERE p.code='lawyer' AND c.capability='deadline:confirm'`)).rowCount;

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    await seedSyntheticTenants(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    owner.on("notice", (n) => notices.push(String(n.message)));
    await owner.connect();
    appPool = new pg.Pool({ connectionString: db.appUrl, max: 2 });
    workerPool = new pg.Pool({ connectionString: db.workerUrl, max: 2 });
  }, 180_000);

  afterAll(async () => {
    await Promise.allSettled([owner?.end(), appPool?.end(), workerPool?.end()]);
    await db?.stop();
  });

  it("controle: com o dono do scratch (superuser) login, fila de coleta e outbox funcionam", async () => {
    expect((await owner.query(`SELECT rolsuper FROM pg_roles WHERE rolname=current_user`)).rows[0].rolsuper).toBe(true);
    await insertPending();
    expect(await probe()).toEqual({ login: 1, claimRun: 1, claimOutbox: 1 });
  });

  it("ACHADO: com dono NOSUPERUSER e NOBYPASSRLS as funções existentes devolvem zero linhas, em silêncio", async () => {
    await owner.query(`CREATE ROLE ${ROLE} NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOLOGIN`);
    const objs = await owner.query(`
      SELECT 'TABLE' AS kind, format('%I.%I', schemaname, tablename) AS name FROM pg_tables WHERE schemaname = 'public'
      UNION ALL SELECT 'FUNCTION', p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app_private'`);
    for (const o of objs.rows) await owner.query(`ALTER ${o.kind} ${o.name} OWNER TO ${ROLE}`);
    await owner.query(`GRANT USAGE, CREATE ON SCHEMA public, app_private TO ${ROLE}`);
    expect((await owner.query(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=$1`, [ROLE])).rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
    await seedPending();
    await insertPending();
    expect(await probe()).toEqual({ login: 0, claimRun: 0, claimOutbox: 0 }); // nenhuma exceção: falha silenciosa
    // as tabelas continuam isoladas por RLS para os papéis de runtime (nada vazou)
    await expect(workerPool.query(`SELECT 1 FROM collection_runs`)).rejects.toThrow(/permission denied/i);
  });

  it("a concessão de deadline:confirm com esse dono é PULADA com WARNING e não concede nada (falha segura, nunca no-op silencioso)", async () => {
    await owner.query(`DELETE FROM profile_capabilities WHERE capability='deadline:confirm'`);
    notices.length = 0;
    await asRole(() => owner.query(grantBlock()));
    expect(notices.join(" ")).toMatch(/NAO foi aplicada/);
    expect(await lawyerGrants()).toBe(0);
  });

  it("alternativa medida: dono NOLOGIN, sem SUPERUSER, COM BYPASSRLS restaura as funções existentes e a concessão", async () => {
    await owner.query(`ALTER ROLE ${ROLE} BYPASSRLS`);
    expect((await owner.query(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=$1`, [ROLE])).rows[0]).toEqual({ rolsuper: false, rolbypassrls: true });
    await seedPending();
    await insertPending();
    expect(await probe()).toEqual({ login: 1, claimRun: 1, claimOutbox: 1 });
    notices.length = 0;
    await asRole(() => owner.query(grantBlock()));
    expect(notices.join(" ")).not.toMatch(/NAO foi aplicada/);
    expect(await lawyerGrants()).toBe(2); // só o perfil lawyer dos dois escritórios
    expect((await owner.query(`SELECT 1 FROM profile_capabilities c JOIN access_profiles p ON p.id=c.profile_id WHERE p.code<>'lawyer' AND c.capability='deadline:confirm'`)).rowCount).toBe(0);
    await asRole(() => owner.query(grantBlock())); // idempotente
    expect(await lawyerGrants()).toBe(2);
  });

  it("D-017: o migrator RECUSA rodar com dono sem SUPERUSER nem BYPASSRLS (falha explícita em vez de funções que devolvem zero linhas)", async () => {
    /* SECRET_SCAN_ALLOW_SYNTHETIC_BEGIN */
    const weak = { user: "juridico_migrator_fraco", password: "senha-sintetica-migrator-1" };
    await owner.query(`CREATE ROLE ${weak.user} LOGIN PASSWORD '${weak.password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`);
    /* SECRET_SCAN_ALLOW_SYNTHETIC_END */
    const url = new URL(db.ownerUrl);
    url.username = weak.user;
    url.password = weak.password;
    await expect(runMigrations(url.toString())).rejects.toThrow(/MIGRATION_OWNER_WITHOUT_BYPASSRLS/);
  });

  it("as funções novas do módulo de prazos NÃO são SECURITY DEFINER (triggers com os privilégios de quem escreve)", async () => {
    const r = await owner.query(`SELECT proname, prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app_private' AND proname IN ('deadline_revisions_append_only','process_deadlines_guard')`);
    expect(r.rows.map((x) => [x.proname, x.prosecdef]).sort()).toEqual([["deadline_revisions_append_only", false], ["process_deadlines_guard", false]]);
    // e não há função definer de prazos que o worker possa executar
    const exec = await owner.query(`SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app_private' AND p.proname ~* '(deadline|prazo)' AND has_function_privilege('juridico_worker', p.oid, 'EXECUTE') AND p.proname NOT LIKE '%guard' AND p.proname NOT LIKE '%append_only'`);
    expect(exec.rowCount).toBe(0);
  });
});
