import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../../api/src/database/migrator";
import { datajudResult, datajudHit, movimentos } from "../../api/src/modules/legal-integrations/collection/collection.fixtures";
import type { CollectionQuery, DiscoveryPage, ProcessDiscoverySource } from "../../api/src/modules/legal-integrations/collection/collection.ports";
import type { ProcessDetailSource } from "../../api/src/modules/legal-integrations/collection/collection.orchestrator";
import { LabNotConfiguredError, type DatajudResult } from "../../api/src/modules/legal-integrations/datajud.client";
import { runCollectionLoop, startCollection } from "../src/collection";
import { processOnce } from "../src/outbox";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const N = (i: number) => String(i).padStart(20, "0");
const QUERY: CollectionQuery = { numeroOab: "00000", ufOab: "DF", itensPorPagina: 100 };
const FAST_ENV = { WORKER_COLLECTION: "1", DATAJUD_MIN_INTERVAL_MS: "0", DJEN_MIN_INTERVAL_MS: "0", COLLECTION_IDLE_MS: "500" } as NodeJS.ProcessEnv;

class FakeDatajud implements ProcessDetailSource {
  calls: string[] = [];
  onCall: (n: number) => void = () => undefined;
  constructor(private readonly answer: (numero: string) => DatajudResult = (n) => datajudResult({ processos: [datajudHit({ numeroProcesso: n, movimentos: movimentos(4) })] })) {}
  async searchByNumber(numero: string): Promise<DatajudResult> {
    this.calls.push(numero);
    this.onCall(this.calls.length);
    return this.answer(numero);
  }
}
class FakeDiscovery implements ProcessDiscoverySource {
  fetched: number[] = [];
  constructor(private readonly byOab: Record<string, string[]>) {}
  async fetchPage(q: CollectionQuery, pagina: number): Promise<DiscoveryPage> {
    this.fetched.push(pagina);
    const numbers = this.byOab[q.numeroOab] ?? [];
    return {
      processes: numbers.map((numero) => ({ numero, ultimaPublicacao: "2026-11-01" })),
      descartados: 0, totalNaFonte: numbers.length, totalTruncado: false, proximaPagina: null, janelaEsgotada: false, failure: null,
    };
  }
}

describe("worker: coleta processual", () => {
  let db: ScratchDb;
  let owner: pg.Client;
  let app: pg.Client;
  let pool: pg.Pool;

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    app = new pg.Client({ connectionString: db.appUrl });
    pool = new pg.Pool({ connectionString: db.workerUrl, max: 4 });
    await Promise.all([owner.connect(), app.connect()]);
    await owner.query(`INSERT INTO tenants (id, slug, name) VALUES ($1,'a','A'),($2,'b','B')`, [A, B]);
  }, 180_000);
  afterAll(async () => {
    await Promise.allSettled([owner?.end(), app?.end(), pool?.end()]);
    await db?.stop();
  });
  beforeEach(async () => {
    await owner.query(`DELETE FROM collection_items; DELETE FROM collection_runs; DELETE FROM tracked_processes; DELETE FROM audit_events WHERE action LIKE 'collection.%'`);
  });

  async function createRun(tenant: string, oab = "00000", fp = `fp-${Math.random()}`): Promise<string> {
    await app.query("BEGIN");
    await app.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
    const r = await app.query(
      `INSERT INTO collection_runs (tenant_id, origin, mode, query, query_fingerprint) VALUES ($1,'HUMAN','FULL',$2::jsonb,$3) RETURNING id`,
      [tenant, JSON.stringify({ ...QUERY, numeroOab: oab }), fp],
    );
    await app.query("COMMIT");
    return r.rows[0].id as string;
  }
  const runStatus = async (id: string) => (await owner.query(`SELECT status FROM collection_runs WHERE id=$1`, [id])).rows[0].status as string;

  /** Roda a coleta até `until` ser verdadeiro (ou estourar o prazo) e então pede parada. */
  async function runUntil(deps: { datajud: ProcessDetailSource; discovery: ProcessDiscoverySource; workerId: string }, until: () => Promise<boolean>) {
    let running = true;
    const done = startCollection({ pool, env: FAST_ENV, isRunning: () => running, ...deps });
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline && !(await until())) await new Promise((r) => setTimeout(r, 100));
    running = false;
    await done;
  }

  it("coleta ponta a ponta com o role do worker, sem acesso direto às tabelas", async () => {
    const run = await createRun(A);
    const datajud = new FakeDatajud((n) => (Number(n) <= 8 ? datajudResult({ processos: [datajudHit({ numeroProcesso: n, movimentos: movimentos(4) })] }) : datajudResult({ processos: [], total: 0 })));
    const discovery = new FakeDiscovery({ "00000": Array.from({ length: 12 }, (_, i) => N(i + 1)) });
    await runUntil({ datajud, discovery, workerId: "w-test" }, async () => (await runStatus(run)) === "COMPLETED");

    expect(await runStatus(run)).toBe("COMPLETED");
    const t = (await owner.query(`SELECT datajud_quality q, count(*)::int n, sum(movement_count)::int mov FROM tracked_processes WHERE tenant_id=$1 GROUP BY 1 ORDER BY 1`, [A])).rows;
    expect(t).toEqual([{ q: "CONCLUSIVE", n: 8, mov: 32 }, { q: "NOT_FOUND", n: 4, mov: 0 }]);
    expect(datajud.calls).toHaveLength(12);
    const audit = (await owner.query(`SELECT tenant_id, origin FROM audit_events WHERE action='collection.run.finished'`)).rows;
    expect(audit).toEqual([{ tenant_id: A, origin: "worker" }]);
    await expect(pool.query(`SELECT 1 FROM tracked_processes`)).rejects.toThrow(/permission denied/);
  });

  it("dois tenants na mesma fila: cada resultado fica só no seu tenant", async () => {
    const runA = await createRun(A, "11111");
    const runB = await createRun(B, "22222");
    const datajud = new FakeDatajud();
    const discovery = new FakeDiscovery({ "11111": [N(1), N(2), N(3)], "22222": [N(2), N(9)] });
    await runUntil({ datajud, discovery, workerId: "w-test" }, async () => (await runStatus(runA)) === "COMPLETED" && (await runStatus(runB)) === "COMPLETED");

    const numbers = async (tenant: string) =>
      (await owner.query(`SELECT process_number FROM tracked_processes WHERE tenant_id=$1 ORDER BY 1`, [tenant])).rows.map((r) => r.process_number);
    expect(await numbers(A)).toEqual([N(1), N(2), N(3)]);
    expect(await numbers(B)).toEqual([N(2), N(9)]);
    await app.query("BEGIN");
    await app.query(`SELECT set_config('app.tenant_id', $1, true)`, [B]);
    const seen = (await app.query(`SELECT process_number FROM tracked_processes ORDER BY 1`)).rows.map((r) => r.process_number);
    await app.query("COMMIT");
    expect(seen).toEqual([N(2), N(9)]);
    expect(datajud.calls).toHaveLength(5); // cada tenant consulta o seu; o mesmo número em tenants distintos não é compartilhado
  });

  describe("um único worker de coleta por banco (lock consultivo de sessão)", () => {
    const advisory = async () => (await owner.query(`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND granted`)).rows[0].n as number;
    const waitFor = async (cond: () => Promise<boolean>, ms = 30_000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await cond()) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error("tempo esgotado");
    };
    function slowSource(tag: string, stats: { inFlight: number; max: number; by: Record<string, number> }): ProcessDetailSource {
      return {
        async searchByNumber(n) {
          stats.inFlight += 1;
          stats.max = Math.max(stats.max, stats.inFlight);
          stats.by[tag] = (stats.by[tag] ?? 0) + 1;
          await new Promise((r) => setTimeout(r, 120));
          stats.inFlight -= 1;
          return datajudResult({ processos: [datajudHit({ numeroProcesso: n, movimentos: movimentos(2) })] });
        },
      };
    }

    it("dois workers no mesmo banco: só o líder consulta (nunca mais de 1 requisição em voo) e o outro assume quando o líder para", async () => {
      const stats = { inFlight: 0, max: 0, by: {} as Record<string, number> };
      const discovery = new FakeDiscovery({ "00000": [1, 2, 3, 4, 5, 6].map(N), "11111": [11, 12, 13, 14].map(N) });
      const poolB = new pg.Pool({ connectionString: db.workerUrl, max: 4 }); // "outro processo"
      let runA = true;
      let runB = true;
      const a = startCollection({ pool, env: FAST_ENV, isRunning: () => runA, datajud: slowSource("a", stats), discovery, workerId: "a", standbyMs: 100 });
      await waitFor(async () => (await advisory()) === 1);
      const b = startCollection({ pool: poolB, env: FAST_ENV, isRunning: () => runB, datajud: slowSource("b", stats), discovery, workerId: "b", standbyMs: 100 });
      try {
        const run1 = await createRun(A, "00000");
        await waitFor(async () => (await runStatus(run1)) === "COMPLETED");
        expect(stats.by.b ?? 0).toBe(0); // o standby não consultou nada
        expect(stats.max).toBe(1);
        expect(await advisory()).toBe(1);

        runA = false; // o líder para e libera o lock
        await a;
        const run2 = await createRun(A, "11111");
        await waitFor(async () => (await runStatus(run2)) === "COMPLETED");
        expect(stats.by.b).toBe(4); // o standby assumiu
        expect(stats.max).toBe(1);

      } finally {
        runA = false;
        runB = false;
        await Promise.allSettled([a, b]);
        await poolB.end().catch(() => undefined);
      }
      expect(await advisory()).toBe(0);
    }, 90_000);

    it("REGRESSÃO do outbox: com o líder de coleta ocupando uma conexão do pool (max 4), o outbox continua publicando; e a liderança é liberada ao parar", async () => {
      const stats = { inFlight: 0, max: 0, by: {} as Record<string, number> };
      const discovery = new FakeDiscovery({ "00000": [41, 42, 43, 44, 45, 46].map(N) });
      const small = new pg.Pool({ connectionString: db.workerUrl, max: 4 }); // mesmo tamanho do worker real (main.ts)
      let run = true;
      const loop = startCollection({ pool: small, env: FAST_ENV, isRunning: () => run, datajud: slowSource("a", stats), discovery, workerId: "a", standbyMs: 100 });
      try {
        await waitFor(async () => (await advisory()) === 1);
        const runId = await createRun(A, "00000");
        await owner.query(`DELETE FROM outbox_effects; DELETE FROM outbox_events`);
        const ids: string[] = [];
        for (let i = 0; i < 3; i += 1) {
          const ev = await owner.query(`INSERT INTO outbox_events (tenant_id, event_type, payload, status, correlation_id) VALUES ($1,'SessionHeartbeat','{"auditId":"x"}'::jsonb,'PENDING','c') RETURNING id`, [A]);
          ids.push(ev.rows[0].id as string);
        }
        // coleta em andamento (consultas lentas) E outbox processando no mesmo pool
        const drained = await Promise.all([processOnce(small, "ox-1", { limit: 3 }), waitFor(async () => (await runStatus(runId)) === "COMPLETED")]);
        expect(drained[0]).toBe(3);
        const published = (await owner.query(`SELECT count(*)::int n FROM outbox_events WHERE status='PUBLISHED'`)).rows[0].n;
        expect(published).toBe(3);
        expect(stats.max).toBe(1);
      } finally {
        run = false;
        await Promise.allSettled([loop]);
        await small.end().catch(() => undefined);
      }
      expect(await advisory()).toBe(0); // lock liberado ao parar
    }, 90_000);

    it("conexão do líder encerrada à força (queda): o lock some, o líder se retira e o standby assume sem sobreposição", async () => {
      const stats = { inFlight: 0, max: 0, by: {} as Record<string, number> };
      const discovery = new FakeDiscovery({ "00000": [21, 22, 23].map(N), "11111": [31, 32, 33, 34].map(N) });
      const poolB = new pg.Pool({ connectionString: db.workerUrl, max: 4 });
      let runA = true;
      let runB = true;
      const a = startCollection({ pool, env: FAST_ENV, isRunning: () => runA, datajud: slowSource("a", stats), discovery, workerId: "a", standbyMs: 100 });
      await waitFor(async () => (await advisory()) === 1);
      const b = startCollection({ pool: poolB, env: FAST_ENV, isRunning: () => runB, datajud: slowSource("b", stats), discovery, workerId: "b", standbyMs: 100 });
      try {
        const run1 = await createRun(A, "00000");
        await waitFor(async () => (await runStatus(run1)) === "COMPLETED");

        const pid = (await owner.query(`SELECT pid FROM pg_locks WHERE locktype='advisory' AND granted`)).rows[0].pid as number;
        await owner.query("SELECT pg_terminate_backend($1)", [pid]); // derruba a sessão do líder
        const run2 = await createRun(A, "11111");
        await waitFor(async () => (await runStatus(run2)) === "COMPLETED");
        expect(stats.max).toBe(1); // nunca houve duas requisições juntas, nem durante a troca
        expect((stats.by.a ?? 0) + (stats.by.b ?? 0)).toBe(7);

        runA = false;
      } finally {
        runA = false;
        runB = false;
        await Promise.allSettled([a, b]);
        await poolB.end().catch(() => undefined);
      }
      expect(await advisory()).toBe(0);
    }, 90_000);
  });

  it("parada graciosa no meio e retomada por outro worker: conclusivos não são refeitos e o item órfão volta", async () => {
    const run = await createRun(A);
    const discovery = new FakeDiscovery({ "00000": Array.from({ length: 10 }, (_, i) => N(i + 1)) });
    let running = true;
    const first = new FakeDatajud();
    first.onCall = (n) => {
      if (n === 4) running = false; // SIGTERM durante o 4º item: ele termina e é registrado; o resto fica na fila
    };
    await startCollection({ pool, env: FAST_ENV, isRunning: () => running, datajud: first, discovery, workerId: "w-1" });
    expect(first.calls).toHaveLength(4);
    expect(await runStatus(run)).toBe("RUNNING");

    // um terceiro worker "morre" com um item reivindicado e nunca o registra
    const orphan = (await pool.query(`SELECT * FROM app_private.claim_collection_item('w-dead', 600)`)).rows[0];
    await owner.query(`UPDATE collection_items SET locked_until = now() - interval '1 second' WHERE id=$1`, [orphan.out_item_id]);

    const second = new FakeDatajud();
    await runUntil({ datajud: second, discovery, workerId: "w-2" }, async () => (await runStatus(run)) === "COMPLETED");
    expect(await runStatus(run)).toBe("COMPLETED");
    expect(second.calls).toHaveLength(6);
    expect(second.calls.filter((c) => first.calls.includes(c))).toEqual([]);
    expect(second.calls).toContain(orphan.out_process_number);
    const attempts = (await owner.query(`SELECT attempts FROM collection_items WHERE id=$1`, [orphan.out_item_id])).rows[0].attempts;
    expect(attempts).toBe(2);
    expect((await owner.query(`SELECT count(*)::int n FROM tracked_processes WHERE datajud_quality='CONCLUSIVE'`)).rows[0].n).toBe(10);
  });

  it("falha do DataJud não apaga o que já havia sido coletado", async () => {
    const discovery = new FakeDiscovery({ "00000": [N(1), N(2)] });
    const run1 = await createRun(A);
    await runUntil({ datajud: new FakeDatajud(), discovery, workerId: "w-1" }, async () => (await runStatus(run1)) === "COMPLETED");
    const before = (await owner.query(`SELECT process_number, datajud_quality, movement_count, snapshot FROM tracked_processes ORDER BY 1`)).rows;

    const run2 = await createRun(A);
    const failing = new FakeDatajud(() => datajudResult({ failure: "BAD_REQUEST" }));
    await runUntil({ datajud: failing, discovery, workerId: "w-1" }, async () => (await runStatus(run2)) === "COMPLETED_WITH_GAPS");
    const after = (await owner.query(`SELECT process_number, datajud_quality, movement_count, snapshot FROM tracked_processes ORDER BY 1`)).rows;
    expect(after).toEqual(before);
    expect(after.every((r) => r.datajud_quality === "CONCLUSIVE")).toBe(true);
  });

  describe("interruptores e laço", () => {
    const sentinelPool = { query: () => Promise.reject(new Error("não deveria tocar no banco")), connect: () => Promise.reject(new Error("não deveria tocar no banco")) } as unknown as pg.Pool;

    it("desligada por padrão: não consulta nada e não toca no banco", async () => {
      await expect(startCollection({ pool: sentinelPool, env: {} as NodeJS.ProcessEnv, isRunning: () => true, workerId: "w" })).resolves.toBeUndefined();
      await expect(startCollection({ pool: sentinelPool, env: { WORKER_COLLECTION: "0" } as NodeJS.ProcessEnv, isRunning: () => true, workerId: "w" })).resolves.toBeUndefined();
    });

    it("ligada sem a chave do DataJud: registra o erro e não inicia", async () => {
      await expect(startCollection({ pool: sentinelPool, env: { WORKER_COLLECTION: "1" } as NodeJS.ProcessEnv, isRunning: () => true, workerId: "w" })).resolves.toBeUndefined();
    });

    it("valor inválido de configuração falha na partida", async () => {
      await expect(
        startCollection({ pool: sentinelPool, env: { WORKER_COLLECTION: "1", DATAJUD_MIN_INTERVAL_MS: "abc" } as NodeJS.ProcessEnv, isRunning: () => true, workerId: "w" }),
      ).rejects.toThrow();
    });

    it("chave ausente durante a execução encerra o laço; erro inesperado recua e continua", async () => {
      const logs: string[] = [];
      const missing = { runOnce: async () => { throw new LabNotConfiguredError("x"); } };
      await runCollectionLoop({ orchestrator: missing, isRunning: () => true, idleMs: 1, log: (_l, e) => logs.push(e) });
      expect(logs).toEqual(["collection.loop.stopped"]);

      let calls = 0;
      let running = true;
      const flaky = { runOnce: async () => { calls += 1; if (calls >= 3) running = false; throw new Error("banco caiu"); } };
      const slept: number[] = [];
      await runCollectionLoop({ orchestrator: flaky, isRunning: () => running, idleMs: 1, errorBackoffMs: 7, sleep: async (ms) => void slept.push(ms) });
      expect(calls).toBe(3);
      expect(slept).toEqual([7, 7, 7]);
    });

    it("sem trabalho, dorme o intervalo ocioso e respeita o pedido de parada", async () => {
      let running = true;
      const slept: number[] = [];
      const idle = { runOnce: async () => "idle" as const };
      await runCollectionLoop({ orchestrator: idle, isRunning: () => running, idleMs: 123, sleep: async (ms) => { slept.push(ms); running = false; } });
      expect(slept).toEqual([123]);
    });
  });
});
