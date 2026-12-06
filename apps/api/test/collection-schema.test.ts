import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { checksumOf, pendingCount, runMigrations } from "../src/database/migrator";
import { MIGRATIONS } from "../src/database/migrations";
import { summarizeRun } from "../src/modules/legal-integrations/collection/collection-policy";
import type { ItemStatus } from "../src/modules/legal-integrations/collection/collection.types";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const N = (i: number) => String(i).padStart(20, "0");
/** Checksum da migration `init` em HEAD antes da coleta: prova de que a coleta é puramente aditiva. */
const INIT_CHECKSUM = "2a5245d95497f96652472fc9d34b3586a351cb8272e40e75c9832199f067dcfc";

const candidate = (quality: "CONCLUSIVE" | "PARTIAL", movementCount = 2, updated = "2026-10-01T00:00:00.000Z") => ({
  quality,
  processos: [{ numeroProcesso: N(1), movimentos: [], restritoPorSigilo: false }],
  movementCount,
  sourceUpdatedAt: updated,
  sourceTimestamp: "2026-10-02T00:00:00.000Z",
  sigiloLevel: 0,
});

describe("coleta processual: schema, RLS e funções definer", () => {
  let db: ScratchDb;
  let owner: pg.Client;
  let app: pg.Client;
  let worker: pg.Client;

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    app = new pg.Client({ connectionString: db.appUrl });
    worker = new pg.Client({ connectionString: db.workerUrl });
    await Promise.all([owner.connect(), app.connect(), worker.connect()]);
    await owner.query(`INSERT INTO tenants (id, slug, name) VALUES ($1,'a','A'),($2,'b','B')`, [A, B]);
  }, 180_000);

  afterAll(async () => {
    await Promise.allSettled([owner?.end(), app?.end(), worker?.end()]);
    await db?.stop();
  });

  beforeEach(async () => {
    await owner.query(`DELETE FROM collection_items; DELETE FROM collection_runs; DELETE FROM tracked_processes;`);
    await owner.query(`DELETE FROM audit_events WHERE action LIKE 'collection.%'`);
  });

  async function asTenant<T>(tenant: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
    await app.query("BEGIN");
    try {
      await app.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
      const v = await fn(app);
      await app.query("COMMIT");
      return v;
    } catch (e) {
      await app.query("ROLLBACK");
      throw e;
    }
  }

  async function createRun(tenant: string, fingerprint = "fp-1", mode: "FULL" | "INCREMENTAL" = "FULL"): Promise<string> {
    return asTenant(tenant, async (c) => {
      const r = await c.query(
        `INSERT INTO collection_runs (tenant_id, origin, mode, query, query_fingerprint)
         VALUES ($1,'HUMAN',$2,'{"uf":"DF","pagina":1}'::jsonb,$3) RETURNING id`,
        [tenant, mode, fingerprint],
      );
      return r.rows[0].id as string;
    });
  }

  async function discover(runId: string, numbers: (string | { numero: string; ultimaPublicacao?: string; invalido?: boolean })[], done = true, refresh = 24) {
    const processes = numbers.map((n) => (typeof n === "string" ? { numero: n } : n));
    await worker.query(`SELECT app_private.record_collection_discovery($1::uuid,'w1',$2::jsonb,'{}'::jsonb,$3::boolean,$4::int,$5::int)`, [
      runId,
      JSON.stringify(processes),
      done,
      refresh,
      300,
    ]);
  }

  async function claimRun(workerId = "w1") {
    return (await worker.query(`SELECT * FROM app_private.claim_collection_run($1, 300)`, [workerId])).rows;
  }
  async function claimItem(workerId = "w1") {
    return (await worker.query(`SELECT * FROM app_private.claim_collection_item($1, 600)`, [workerId])).rows;
  }
  async function outcome(
    itemId: string,
    o: {
      status: string; retryMs?: number | null; decision?: string; candidate?: unknown; anomaly?: string | null;
      pause?: "TIMER" | "MANUAL" | null; pauseSeconds?: number | null; worker?: string; reason?: string | null;
    },
  ) {
    await worker.query(
      `SELECT app_private.record_collection_outcome($1::uuid,$2,$3,$4::int,$5,$6,$7::int,$8::int,$9,$10,$11::jsonb,$12,$13::int)`,
      [itemId, o.worker ?? "w1", o.status, o.retryMs ?? null, o.reason ?? null, null, 200, 1000, o.decision ?? "KEEP", o.anomaly ?? null,
        o.candidate ? JSON.stringify(o.candidate) : null, o.pause ?? null, o.pauseSeconds ?? null],
    );
  }
  /** Simula uma nova tentativa do mesmo processo: reabre o item e a execução (que havia encerrado). */
  async function reopen() {
    await owner.query(`UPDATE collection_items SET status='PENDING', next_attempt_at=now(), finished_at=NULL; UPDATE collection_runs SET status='RUNNING', finished_at=NULL`);
  }
  async function tracked(tenant: string, number: string) {
    return (await owner.query(`SELECT * FROM tracked_processes WHERE tenant_id=$1 AND process_number=$2`, [tenant, number])).rows[0];
  }
  async function runRow(id: string) {
    return (await owner.query(`SELECT * FROM collection_runs WHERE id=$1`, [id])).rows[0];
  }

  describe("estrutura e privilégios", () => {
    it("é aditiva: init intacto, 13 migrations (prazos, análise, vínculos, automação, identidade, OAB autodeclarada e endurecimento, análise, notificações e monitoramento vêm depois da coleta), pending=0", async () => {
      expect(checksumOf(MIGRATIONS[0].sql)).toBe(INIT_CHECKSUM);
      expect(MIGRATIONS.map((m) => m.id)).toEqual(["20260826120000-init", "20261116120000-collection", "20261117120000-prazos", "20261118120000-analise-processual", "20261118130000-prazos-vinculos", "20261121120000-prazos-automacao", "20261122120000-auth-identidade", "20261123120000-auth-autodeclarada", "20261124120000-auth-oab-confirmada", "20261124120000-auth-endurecimento", "20261130120000-analise-consumo", "20261130130000-prazos-snapshot-datajud", "20261201120000-notificacoes", "20261201130000-monitoramento-processos", "20261202120000-notificacoes-publicacao"]);
      expect(await pendingCount(db.ownerUrl)).toBe(0);
      expect((await runMigrations(db.ownerUrl)).applied).toEqual([]);
    });

    it("RLS habilitada e forçada nas três tabelas", async () => {
      const r = await owner.query(
        `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('collection_runs','collection_items','tracked_processes') ORDER BY 1`,
      );
      expect(r.rows).toHaveLength(3);
      for (const row of r.rows) expect([row.relname, row.relrowsecurity, row.relforcerowsecurity]).toEqual([row.relname, true, true]);
    });

    it("o worker não tem nenhum privilégio direto nas tabelas", async () => {
      const r = await owner.query(
        `SELECT t.tbl, p.priv, has_table_privilege('juridico_worker', t.tbl, p.priv) AS ok
         FROM (VALUES ('collection_runs'),('collection_items'),('tracked_processes')) t(tbl)
         CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE')) p(priv)`,
      );
      expect(r.rows.filter((x) => x.ok)).toEqual([]);
      for (const t of ["collection_runs", "collection_items", "tracked_processes"]) {
        await expect(worker.query(`SELECT 1 FROM ${t}`)).rejects.toThrow(/permission denied/);
      }
    });

    it("worker não executa a função interna nem a de retenção; app não executa nenhuma função do worker", async () => {
      await expect(worker.query(`SELECT app_private.finish_collection_run_if_done(gen_random_uuid())`)).rejects.toThrow(/permission denied/);
      await expect(
        worker.query(`SELECT * FROM app_private.purge_collection_data($1::uuid, now(), now(), now())`, [A]),
      ).rejects.toThrow(/permission denied/);
      await expect(app.query(`SELECT * FROM app_private.claim_collection_item('x', 60)`)).rejects.toThrow(/permission denied/);
      await expect(app.query(`SELECT * FROM app_private.purge_collection_data($1::uuid, now(), now(), now())`, [A])).rejects.toThrow(/permission denied/);
    });

    it("app: sem DELETE, sem inserir itens/rastreados, sem alterar colunas fora do controle", async () => {
      const run = await createRun(A);
      await expect(asTenant(A, (c) => c.query(`DELETE FROM collection_runs WHERE id=$1`, [run]))).rejects.toThrow(/permission denied/);
      await expect(asTenant(A, (c) => c.query(`UPDATE collection_runs SET query='{}'::jsonb WHERE id=$1`, [run]))).rejects.toThrow(/permission denied/);
      await expect(
        asTenant(A, (c) => c.query(`INSERT INTO collection_items (tenant_id, run_id, process_number) VALUES ($1,$2,'1')`, [A, run])),
      ).rejects.toThrow(/permission denied/);
      await expect(asTenant(A, (c) => c.query(`INSERT INTO tracked_processes (tenant_id, process_number) VALUES ($1,'1')`, [A]))).rejects.toThrow(/permission denied/);
    });
  });

  describe("isolamento por tenant", () => {
    it("cada tenant só vê as próprias linhas; sem contexto não vê nada; não grava em nome de outro", async () => {
      const runA = await createRun(A, "fp-a");
      const runB = await createRun(B, "fp-b");
      await claimRun();
      await claimRun();
      await discover(runA, [N(1), N(2)]);
      await discover(runB, [N(3)]);
      for (const [tenant, own, runs, items, trk] of [[A, runA, 1, 2, 2], [B, runB, 1, 1, 1]] as const) {
        const seen = await asTenant(tenant, async (c) => ({
          runs: (await c.query(`SELECT id FROM collection_runs`)).rows,
          items: (await c.query(`SELECT 1 FROM collection_items`)).rowCount,
          trk: (await c.query(`SELECT 1 FROM tracked_processes`)).rowCount,
        }));
        expect(seen.runs.map((r) => r.id)).toEqual([own]);
        expect([seen.runs.length, seen.items, seen.trk]).toEqual([runs, items, trk]);
      }
      expect((await app.query(`SELECT 1 FROM collection_runs`)).rowCount).toBe(0);
      expect((await app.query(`SELECT 1 FROM tracked_processes`)).rowCount).toBe(0);
      await expect(
        asTenant(B, (c) =>
          c.query(`INSERT INTO collection_runs (tenant_id, origin, mode, query, query_fingerprint) VALUES ($1,'HUMAN','FULL','{}'::jsonb,'x')`, [A]),
        ),
      ).rejects.toThrow(/row-level security/);
      await expect(
        asTenant(B, (c) => c.query(`UPDATE collection_runs SET status='CANCELLED' WHERE id=$1`, [runA])),
      ).resolves.toMatchObject({ rowCount: 0 });
      expect((await runRow(runA)).status).toBe("RUNNING");
    });

    it("o worker reivindica entre tenants e o tenant vem sempre da linha", async () => {
      const runA = await createRun(A, "fp-a");
      const runB = await createRun(B, "fp-b");
      const claimed = [...(await claimRun()), ...(await claimRun())];
      expect(new Set(claimed.map((r) => r.out_tenant_id))).toEqual(new Set([A, B]));
      expect(await claimRun()).toEqual([]);
      await discover(runA, [N(1)]);
      await discover(runB, [N(1)]);
      const items = [...(await claimItem()), ...(await claimItem())];
      expect(items.map((i) => i.out_tenant_id).sort()).toEqual([A, B]);
      expect((await owner.query(`SELECT count(*)::int n FROM tracked_processes WHERE process_number=$1`, [N(1)])).rows[0].n).toBe(2);
    });
  });

  describe("fluxo da fila", () => {
    it("execução ativa única por tenant e consulta; liberada após o término", async () => {
      const run = await createRun(A);
      await expect(createRun(A)).rejects.toThrow(/duplicate key/);
      await expect(createRun(B)).resolves.toBeTruthy();
      await claimRun();
      await discover(run, []);
      expect((await runRow(run)).status).toBe("COMPLETED");
      await expect(createRun(A)).resolves.toBeTruthy();
    });

    it("descoberta: deduplica, registra número inválido e guarda checkpoint", async () => {
      const run = await createRun(A);
      await claimRun();
      await worker.query(`SELECT app_private.record_collection_discovery($1::uuid,'w1',$2::jsonb,$3::jsonb,false,24,300)`, [
        run,
        JSON.stringify([
          { numero: N(1), ultimaPublicacao: "2026-11-01" },
          { numero: N(1), ultimaPublicacao: "2026-11-05" },
          { numero: N(2) },
          { numero: "12.345-6", invalido: true },
        ]),
        JSON.stringify({ proximaPagina: 2 }),
      ]);
      const r = await runRow(run);
      expect(r.discovery_state).toEqual({ proximaPagina: 2 });
      expect(r.discovery_done).toBe(false);
      expect(r.status).toBe("RUNNING");
      const items = (await owner.query(`SELECT process_number, status FROM collection_items WHERE run_id=$1 ORDER BY 1`, [run])).rows;
      expect(items).toEqual([
        { process_number: N(1), status: "PENDING" },
        { process_number: N(2), status: "PENDING" },
        { process_number: "123456", status: "SKIPPED_INVALID_NUMBER" },
      ]);
      expect(String((await tracked(A, N(1))).last_publication_at.toISOString()).slice(0, 10)).toBe("2026-11-05");
      expect(await tracked(A, "123456")).toBeUndefined();
      // itens só são reivindicados depois que a descoberta termina
      expect(await claimItem()).toEqual([]);
    });

    it("apenas o dono do lease grava a descoberta; outro worker é recusado", async () => {
      const run = await createRun(A);
      await claimRun("w1");
      await expect(
        worker.query(`SELECT app_private.record_collection_discovery($1::uuid,'w2','[]'::jsonb,'{}'::jsonb,true,24,300)`, [run]),
      ).rejects.toThrow(/collection_run_not_owned/);
    });

    it("descoberta com lease vencido é reivindicada por outro worker e retoma do checkpoint", async () => {
      const run = await createRun(A);
      await claimRun("w1");
      await worker.query(`SELECT app_private.record_collection_discovery($1::uuid,'w1','[]'::jsonb,'{"proximaPagina":3}'::jsonb,false,24,300)`, [run]);
      await owner.query(`UPDATE collection_runs SET locked_until = now() - interval '1 minute' WHERE id=$1`, [run]);
      const again = await claimRun("w2");
      expect(again).toHaveLength(1);
      expect(again[0].out_discovery_state).toEqual({ proximaPagina: 3 });
    });

    it("lease de item vencido (queda do worker) devolve o item e conta a tentativa", async () => {
      const run = await createRun(A);
      await claimRun();
      await discover(run, [N(1)]);
      const [first] = await claimItem("w1");
      expect(first.out_attempts).toBe(1);
      expect(await claimItem("w2")).toEqual([]);
      await owner.query(`UPDATE collection_items SET locked_until = now() - interval '1 second' WHERE id=$1`, [first.out_item_id]);
      const [second] = await claimItem("w2");
      expect([second.out_item_id, second.out_attempts]).toEqual([first.out_item_id, 2]);
      await expect(outcome(first.out_item_id, { status: "CONCLUSIVE_DATA", worker: "w1" })).rejects.toThrow(/collection_item_not_owned/);
    });

    it("encerramento limpo devolve o item sem consumir tentativa", async () => {
      const run = await createRun(A);
      await claimRun();
      await discover(run, [N(1)]);
      const [it1] = await claimItem();
      await worker.query(`SELECT app_private.release_collection_item($1::uuid,'w1')`, [it1.out_item_id]);
      const [again] = await claimItem();
      expect([again.out_item_id, again.out_attempts]).toEqual([it1.out_item_id, 1]);
    });

    it("INCOMPLETE com retentativa agendada mantém a execução aberta; esgotada vira lacuna e fecha com auditoria", async () => {
      const run = await createRun(A);
      await claimRun();
      await discover(run, [N(1), N(2)]);
      const [i1] = await claimItem();
      await outcome(i1.out_item_id, { status: "INCOMPLETE", retryMs: 60_000, reason: "PARTIAL_SHARDS" });
      const [i2] = await claimItem();
      await outcome(i2.out_item_id, { status: "CONCLUSIVE_NOT_FOUND", decision: "REPLACE" });
      expect(await claimItem()).toEqual([]); // retentativa ainda não venceu
      expect((await runRow(run)).status).toBe("RUNNING");
      await owner.query(`UPDATE collection_items SET next_attempt_at = now() - interval '1 second' WHERE id=$1`, [i1.out_item_id]);
      const [retry] = await claimItem();
      expect([retry.out_item_id, retry.out_attempts]).toEqual([i1.out_item_id, 2]);
      await outcome(retry.out_item_id, { status: "INCOMPLETE", retryMs: null });
      const r = await runRow(run);
      expect(r.status).toBe("COMPLETED_WITH_GAPS");
      expect(r.finished_at).not.toBeNull();
      const audit = (await owner.query(`SELECT tenant_id, actor_user_id, origin, metadata FROM audit_events WHERE action='collection.run.finished'`)).rows;
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ tenant_id: A, actor_user_id: null, origin: "worker" });
      expect(audit[0].metadata.itemCounts).toEqual({ INCOMPLETE: 1, CONCLUSIVE_NOT_FOUND: 1 });
      expect(JSON.stringify(audit[0].metadata)).not.toContain(N(1));
    });

    it("o resumo no banco concorda com a política de domínio (summarizeRun)", async () => {
      const run = await createRun(A);
      await claimRun();
      const numbers = Array.from({ length: 6 }, (_, i) => N(i + 1));
      await discover(run, numbers);
      const plan: [string, number | null][] = [
        ["CONCLUSIVE_DATA", null], ["CONCLUSIVE_NOT_FOUND", null], ["SKIPPED_SIGILO", null],
        ["FAILED_PERMANENT", null], ["INCOMPLETE", null], ["CONCLUSIVE_DATA", null],
      ];
      for (const [status, retry] of plan) {
        const [it1] = await claimItem();
        await outcome(it1.out_item_id, { status, retryMs: retry });
      }
      const rows = (await owner.query(`SELECT status, next_attempt_at IS NOT NULL AS retry FROM collection_items WHERE run_id=$1`, [run])).rows;
      const summary = summarizeRun(rows.map((r) => ({ status: r.status as ItemStatus, retryScheduled: r.retry })));
      expect(summary.total).toBe(6);
      expect((await runRow(run)).status).toBe(summary.status);
      expect(summary.status).toBe("COMPLETED_WITH_GAPS");
    });

    it("pausa por tempo (circuit breaker) bloqueia a fila e retoma sozinha ao vencer", async () => {
      const run = await createRun(A);
      await claimRun();
      await discover(run, [N(1), N(2)]);
      const [i1] = await claimItem();
      await outcome(i1.out_item_id, { status: "INCOMPLETE", retryMs: 0, pause: "TIMER", pauseSeconds: 300, reason: "CIRCUIT_OPEN" });
      expect((await runRow(run)).status).toBe("PAUSED");
      expect(await claimItem()).toEqual([]);
      await owner.query(`UPDATE collection_runs SET next_attempt_at = now() - interval '1 second' WHERE id=$1`, [run]);
      expect(await claimItem()).toHaveLength(1);
      expect((await runRow(run)).status).toBe("RUNNING");
    });

    it("pausa manual (credencial recusada) só sai por ação do app", async () => {
      const run = await createRun(A);
      await claimRun();
      await discover(run, [N(1), N(2)]);
      const [i1] = await claimItem();
      await outcome(i1.out_item_id, { status: "FAILED_PERMANENT", pause: "MANUAL", reason: "UNAUTHORIZED" });
      const r = await runRow(run);
      expect([r.status, r.next_attempt_at, r.pause_reason]).toEqual(["PAUSED", null, "UNAUTHORIZED"]);
      expect(await claimItem()).toEqual([]);
      await asTenant(A, (c) => c.query(`UPDATE collection_runs SET status='RUNNING', pause_reason=NULL, updated_at=now() WHERE id=$1`, [run]));
      expect(await claimItem()).toHaveLength(1);
    });

    it("execução cancelada pelo app deixa de entregar itens", async () => {
      const run = await createRun(A);
      await claimRun();
      await discover(run, [N(1)]);
      await asTenant(A, (c) => c.query(`UPDATE collection_runs SET status='CANCELLED', updated_at=now() WHERE id=$1`, [run]));
      expect(await claimItem()).toEqual([]);
    });

    it("falha da execução registra auditoria de FAILURE e libera a consulta ativa", async () => {
      const run = await createRun(A);
      await claimRun();
      await worker.query(`SELECT app_private.fail_collection_run($1::uuid,'w1','DJEN_INDISPONIVEL')`, [run]);
      expect((await runRow(run)).status).toBe("FAILED");
      expect((await owner.query(`SELECT result FROM audit_events WHERE action='collection.run.failed'`)).rows).toEqual([{ result: "FAILURE" }]);
      await expect(createRun(A)).resolves.toBeTruthy();
    });
  });

  describe("último resultado conclusivo é sempre preservado", () => {
    async function oneItem(number = N(1), tenant = A) {
      const run = await createRun(tenant, `fp-${number}-${Math.random()}`);
      await claimRun();
      await discover(run, [number]);
      return { run, claim: async () => (await claimItem())[0] };
    }

    it("grava o conclusivo e depois não deixa parcial, vazio, falha nem fonte antiga degradá-lo", async () => {
      const { claim } = await oneItem();
      const c1 = await claim();
      await outcome(c1.out_item_id, { status: "CONCLUSIVE_DATA", decision: "REPLACE", candidate: candidate("CONCLUSIVE", 5) });
      const base = await tracked(A, N(1));
      expect([base.datajud_quality, base.movement_count, base.collected_at !== null]).toEqual(["CONCLUSIVE", 5, true]);

      const ctx = async (id: string) => (await worker.query(`SELECT * FROM app_private.collection_item_context($1::uuid,'w1')`, [id])).rows[0];
      const attempts: { status: string; decision: string; candidate?: unknown }[] = [
        { status: "INCOMPLETE", decision: "REPLACE", candidate: candidate("PARTIAL", 99) },
        { status: "CONCLUSIVE_NOT_FOUND", decision: "REPLACE" },
        { status: "INCOMPLETE", decision: "KEEP" },
        { status: "FAILED_PERMANENT", decision: "REPLACE" },
      ];
      for (const a of attempts) {
        await reopen();
        const it2 = await claim();
        expect(await ctx(it2.out_item_id)).toMatchObject({ out_quality: "CONCLUSIVE", out_movement_count: 5 });
        await outcome(it2.out_item_id, { ...a, retryMs: a.status === "INCOMPLETE" ? 1000 : null });
        const after = await tracked(A, N(1));
        expect([after.datajud_quality, after.movement_count, after.snapshot, after.source_updated_at]).toEqual([
          base.datajud_quality, base.movement_count, base.snapshot, base.source_updated_at,
        ]);
        expect(after.last_item_status).toBe(a.status);
      }
    });

    it("trava no banco registra DB_GUARD_KEEP quando o chamador pede para degradar", async () => {
      const { claim } = await oneItem();
      const c1 = await claim();
      await outcome(c1.out_item_id, { status: "CONCLUSIVE_DATA", decision: "REPLACE", candidate: candidate("CONCLUSIVE", 5) });
      await reopen();
      const c2 = await claim();
      await outcome(c2.out_item_id, { status: "CONCLUSIVE_NOT_FOUND", decision: "REPLACE" });
      expect((await owner.query(`SELECT anomaly FROM collection_items WHERE id=$1`, [c2.out_item_id])).rows[0].anomaly).toBe("DB_GUARD_KEEP");
    });

    it("parcial é aceito sem snapshot anterior e substituído por conclusivo; conclusivo mais novo substitui; TOUCH só renova a data", async () => {
      const { claim } = await oneItem();
      const c1 = await claim();
      await outcome(c1.out_item_id, { status: "INCOMPLETE", retryMs: 1000, decision: "REPLACE", candidate: candidate("PARTIAL", 2) });
      expect((await tracked(A, N(1))).datajud_quality).toBe("PARTIAL");
      await reopen();
      const c2 = await claim();
      await outcome(c2.out_item_id, { status: "CONCLUSIVE_DATA", decision: "REPLACE", candidate: candidate("CONCLUSIVE", 7) });
      const t2 = await tracked(A, N(1));
      expect([t2.datajud_quality, t2.movement_count]).toEqual(["CONCLUSIVE", 7]);
      await owner.query(`UPDATE tracked_processes SET collected_at = now() - interval '2 days'`);
      await reopen();
      const c3 = await claim();
      await outcome(c3.out_item_id, { status: "CONCLUSIVE_DATA", decision: "TOUCH" });
      const t3 = await tracked(A, N(1));
      expect(t3.snapshot).toEqual(t2.snapshot);
      // collected_at foi recuado 2 dias antes do TOUCH: só a renovação o deixa mais novo que o valor de t2
      expect(t3.collected_at.getTime()).toBeGreaterThan(t2.collected_at.getTime());
    });

    it("ausência confirmada é registrada como NOT_FOUND quando não havia dado", async () => {
      const { claim } = await oneItem();
      const c1 = await claim();
      await outcome(c1.out_item_id, { status: "CONCLUSIVE_NOT_FOUND", decision: "REPLACE" });
      const t = await tracked(A, N(1));
      expect([t.datajud_quality, t.snapshot]).toEqual(["NOT_FOUND", null]);
    });

    it("integridade: qualidade com dados exige snapshot", async () => {
      await owner.query(`INSERT INTO tracked_processes (tenant_id, process_number) VALUES ($1,'9')`, [A]);
      await expect(owner.query(`UPDATE tracked_processes SET datajud_quality='CONCLUSIVE' WHERE process_number='9'`)).rejects.toThrow(/check constraint/);
      await expect(owner.query(`UPDATE tracked_processes SET snapshot='[]'::jsonb WHERE process_number='9'`)).rejects.toThrow(/check constraint/);
    });
  });

  describe("coleta incremental", () => {
    it("só enfileira o que não tem resultado conclusivo recente ou tem publicação mais nova", async () => {
      const first = await createRun(A, "fp-full");
      await claimRun();
      await discover(first, [{ numero: N(1) }, { numero: N(2) }, { numero: N(3) }, { numero: N(4) }]);
      for (const [status, decision, cand] of [
        ["CONCLUSIVE_DATA", "REPLACE", candidate("CONCLUSIVE")],
        ["CONCLUSIVE_DATA", "REPLACE", candidate("CONCLUSIVE")],
        ["INCOMPLETE", "KEEP", null],
        ["CONCLUSIVE_NOT_FOUND", "REPLACE", null],
      ] as const) {
        const [it1] = await claimItem();
        await outcome(it1.out_item_id, { status, decision, candidate: cand, retryMs: null });
      }
      expect((await runRow(first)).status).toBe("COMPLETED_WITH_GAPS");
      const byNumber = async () =>
        Object.fromEntries((await owner.query(`SELECT process_number, datajud_quality q FROM tracked_processes`)).rows.map((r) => [r.process_number, r.q]));
      const q = await byNumber();
      expect(Object.values(q).sort()).toEqual(["CONCLUSIVE", "CONCLUSIVE", "NONE", "NOT_FOUND"]);

      // um processo conclusivo ganha publicação mais nova que a coleta
      const fresh = Object.entries(q).filter(([, v]) => v === "CONCLUSIVE").map(([k]) => k);
      await owner.query(`UPDATE tracked_processes SET collected_at = now() - interval '3 days' WHERE process_number = $1`, [fresh[0]]);

      const inc = await createRun(A, "fp-inc", "INCREMENTAL");
      await claimRun();
      await discover(
        inc,
        [N(1), N(2), N(3), N(4)].map((n) => ({ numero: n, ultimaPublicacao: n === fresh[0] ? new Date().toISOString().slice(0, 10) : "2020-01-01" })),
        true,
        24,
      );
      const queued = (await owner.query(`SELECT process_number FROM collection_items WHERE run_id=$1 ORDER BY 1`, [inc])).rows.map((r) => r.process_number);
      const expected = Object.entries(q).filter(([k, v]) => v === "NONE" || k === fresh[0]).map(([k]) => k).sort();
      expect(queued).toEqual(expected);
      expect(queued).not.toContain(fresh[1]);
    });

    it("TTL vencido reenfileira mesmo sem publicação nova", async () => {
      const first = await createRun(A, "fp-1");
      await claimRun();
      await discover(first, [N(1)]);
      const [it1] = await claimItem();
      await outcome(it1.out_item_id, { status: "CONCLUSIVE_DATA", decision: "REPLACE", candidate: candidate("CONCLUSIVE") });
      await owner.query(`UPDATE tracked_processes SET collected_at = now() - interval '30 hours'`);
      const inc = await createRun(A, "fp-2", "INCREMENTAL");
      await claimRun();
      await discover(inc, [N(1)], true, 24);
      expect((await owner.query(`SELECT 1 FROM collection_items WHERE run_id=$1`, [inc])).rowCount).toBe(1);
    });
  });

  describe("retenção e exclusão", () => {
    it("a consulta (OAB) é esvaziada assim que a execução encerra, por conclusão ou por falha", async () => {
      const done = await createRun(A, "fp-done");
      await claimRun();
      expect((await runRow(done)).query).not.toEqual({});
      await discover(done, [N(1)]);
      const [it1] = await claimItem();
      await outcome(it1.out_item_id, { status: "CONCLUSIVE_DATA", decision: "REPLACE", candidate: candidate("CONCLUSIVE") });
      expect(await runRow(done)).toMatchObject({ status: "COMPLETED", query: {} });

      const failed = await createRun(A, "fp-failed");
      await claimRun();
      expect((await runRow(failed)).query).not.toEqual({});
      await worker.query(`SELECT app_private.fail_collection_run($1::uuid,'w1','DJEN_INDISPONIVEL')`, [failed]);
      expect(await runRow(failed)).toMatchObject({ status: "FAILED", query: {} });
    });

    it("exige parâmetros explícitos", async () => {
      await expect(owner.query(`SELECT * FROM app_private.purge_collection_data($1::uuid, now(), NULL, now())`, [A])).rejects.toThrow(
        /collection_purge_requires_explicit_parameters/,
      );
      await expect(owner.query(`SELECT * FROM app_private.purge_collection_data(NULL, now(), now(), now())`)).rejects.toThrow(
        /collection_purge_requires_explicit_parameters/,
      );
    });

    it("exclui só o tenant indicado, só o que passou do prazo, e registra auditoria sem dados do processo", async () => {
      const finished: Record<string, string> = {};
      for (const [tenant, key] of [[A, "A"], [B, "B"]] as const) {
        const run = await createRun(tenant, `fp-${key}`);
        await claimRun();
        await discover(run, [N(1), N(2)]);
        for (let i = 0; i < 2; i += 1) {
          const [it1] = await claimItem();
          await outcome(it1.out_item_id, { status: "CONCLUSIVE_DATA", decision: "REPLACE", candidate: candidate("CONCLUSIVE") });
        }
        finished[key] = run;
      }
      const active = await createRun(A, "fp-active"); // em andamento: nunca é apagada
      const cancelled = await createRun(A, "fp-cancelled");
      await owner.query(`UPDATE collection_runs SET status='CANCELLED', updated_at = now() - interval '400 days' WHERE id=$1`, [cancelled]);
      await owner.query(`UPDATE collection_runs SET finished_at = now() - interval '400 days' WHERE id=$1`, [finished.A]);
      await owner.query(`UPDATE tracked_processes SET last_seen_at = now() - interval '800 days' WHERE tenant_id=$1 AND process_number=$2`, [A, N(1)]);

      const r = (await owner.query(
        `SELECT * FROM app_private.purge_collection_data($1::uuid, now() - interval '365 days', now() - interval '30 days', now() - interval '730 days')`,
        [A],
      )).rows[0];
      // runs apagadas: a concluída há 400 dias e a cancelada há 400 dias; consultas esvaziadas: só a cancelada (a concluída já estava vazia)
      expect(r).toEqual({ out_queries_cleared: 1, out_items_deleted: 2, out_runs_deleted: 2, out_tracked_deleted: 1 });

      expect((await owner.query(`SELECT id FROM collection_runs WHERE tenant_id=$1 ORDER BY id`, [A])).rows.map((x) => x.id)).toEqual([active]);
      expect((await runRow(active)).status).toBe("QUEUED");
      expect((await runRow(active)).query).not.toEqual({});
      expect(await tracked(A, N(1))).toBeUndefined();
      expect(await tracked(A, N(2))).toBeDefined();
      // tenant B intacto
      expect((await owner.query(`SELECT 1 FROM collection_runs WHERE tenant_id=$1`, [B])).rowCount).toBe(1);
      expect((await owner.query(`SELECT 1 FROM collection_items WHERE tenant_id=$1`, [B])).rowCount).toBe(2);
      expect((await owner.query(`SELECT 1 FROM tracked_processes WHERE tenant_id=$1`, [B])).rowCount).toBe(2);

      const audit = (await owner.query(`SELECT tenant_id, origin, metadata FROM audit_events WHERE action='collection.data.purged'`)).rows;
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ tenant_id: A, origin: "ops", metadata: { queriesCleared: 1, itemsDeleted: 2, runsDeleted: 2, trackedDeleted: 1 } });
      expect(JSON.stringify(audit[0])).not.toContain(N(1));
    });

    it("exclusão total do tenant (pedido do titular ou encerramento) com prazos no futuro", async () => {
      const run = await createRun(A, "fp-all");
      await claimRun();
      await discover(run, [N(1)]);
      const [it1] = await claimItem();
      await outcome(it1.out_item_id, { status: "CONCLUSIVE_DATA", decision: "REPLACE", candidate: candidate("CONCLUSIVE") });
      const r = (await owner.query(
        `SELECT * FROM app_private.purge_collection_data($1::uuid, now() + interval '1 day', now() + interval '1 day', now() + interval '1 day')`,
        [A],
      )).rows[0];
      expect(r).toEqual({ out_queries_cleared: 0, out_items_deleted: 1, out_runs_deleted: 1, out_tracked_deleted: 1 });
      expect((await owner.query(`SELECT 1 FROM tracked_processes WHERE tenant_id=$1`, [A])).rowCount).toBe(0);
    });
  });
});
