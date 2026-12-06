import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { classifyDatajudResult, decideSnapshot, nextRetry } from "../src/modules/legal-integrations/collection/collection-policy";
import { datajudHit, datajudResult, movimentos, PARTIAL_SHARDS } from "../src/modules/legal-integrations/collection/collection.fixtures";
import type { ClaimedItem, CollectionWorkStore } from "../src/modules/legal-integrations/collection/collection.ports";
import { InMemoryCollectionWorkStore } from "../src/modules/legal-integrations/collection/in-memory-collection.store";
import { PgCollectionWorkStore } from "../src/modules/legal-integrations/collection/pg-collection.store";
import type { DatajudResult } from "../src/modules/legal-integrations/datajud.client";

const N = (i: number) => String(i).padStart(20, "0");
const W = "w1";
const QUERY = { numeroOab: "00000", ufOab: "DF", itensPorPagina: 100 as const };
const RETRY = { baseMs: 1000, maxMs: 60_000, maxAttempts: 3 };

type Harness = {
  store: CollectionWorkStore;
  createRun(tenant: "A" | "B", mode?: "FULL" | "INCREMENTAL"): Promise<string>;
  items(runId: string): Promise<{ processNumber: string; status: string; attempts: number; anomaly: string | null }[]>;
  run(runId: string): Promise<{ status: string; discoveryDone: boolean }>;
  tracked(tenant: "A" | "B", n: string): Promise<{ quality: string; movementCount: number; sourceUpdatedAt: string | null } | null>;
  advance(ms: number): Promise<void>;
  auditActions(): Promise<string[]>;
  reset(): Promise<void>;
  stop(): Promise<void>;
};

async function memoryHarness(): Promise<Harness> {
  let t = 1_000_000_000_000;
  const store = new InMemoryCollectionWorkStore({ now: () => t });
  const mem = { store };
  const tenant = { A: "tenant-A", B: "tenant-B" };
  return {
    store,
    async createRun(tn, mode = "FULL") {
      return mem.store.createRun(tenant[tn], QUERY, mode);
    },
    async items(runId) {
      return [...store.items.values()].filter((i) => i.runId === runId).sort((a, b) => a.processNumber.localeCompare(b.processNumber))
        .map((i) => ({ processNumber: i.processNumber, status: i.status, attempts: i.attempts, anomaly: i.anomaly }));
    },
    async run(runId) {
      const r = store.runs.get(runId)!;
      return { status: r.status, discoveryDone: r.discoveryDone };
    },
    async tracked(tn, n) {
      const r = store.tracked.get(`${tenant[tn]}|${n}`);
      return r ? { quality: r.quality, movementCount: r.movementCount, sourceUpdatedAt: r.sourceUpdatedAt } : null;
    },
    async advance(ms) {
      t += ms;
    },
    async auditActions() {
      return store.audit.map((a) => a.action);
    },
    async reset() {
      store.runs.clear();
      store.items.clear();
      store.tracked.clear();
      store.audit.length = 0;
    },
    async stop() {},
  };
}

const TENANT_ID = { A: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };

async function pgHarness(): Promise<Harness> {
  const db: ScratchDb = await startScratchPostgres();
  await runMigrations(db.ownerUrl);
  const owner = new pg.Client({ connectionString: db.ownerUrl });
  const app = new pg.Client({ connectionString: db.appUrl });
  const workerPool = new pg.Pool({ connectionString: db.workerUrl, max: 2 });
  await Promise.all([owner.connect(), app.connect()]);
  await owner.query(`INSERT INTO tenants (id, slug, name) VALUES ($1,'a','A'),($2,'b','B')`, [TENANT_ID.A, TENANT_ID.B]);
  let fp = 0;
  const shift = (ms: number) => `${ms} milliseconds`;
  return {
    store: new PgCollectionWorkStore(workerPool),
    async createRun(tn, mode = "FULL") {
      await app.query("BEGIN");
      await app.query(`SELECT set_config('app.tenant_id', $1, true)`, [TENANT_ID[tn]]);
      fp += 1;
      const r = await app.query(
        `INSERT INTO collection_runs (tenant_id, origin, mode, query, query_fingerprint) VALUES ($1,'HUMAN',$2,$3::jsonb,$4) RETURNING id`,
        [TENANT_ID[tn], mode, JSON.stringify(QUERY), `fp-${fp}`],
      );
      await app.query("COMMIT");
      return r.rows[0].id as string;
    },
    async items(runId) {
      const r = await owner.query(`SELECT process_number, status, attempts, anomaly FROM collection_items WHERE run_id=$1 ORDER BY process_number`, [runId]);
      return r.rows.map((x) => ({ processNumber: x.process_number, status: x.status, attempts: x.attempts, anomaly: x.anomaly }));
    },
    async run(runId) {
      const r = await owner.query(`SELECT status, discovery_done FROM collection_runs WHERE id=$1`, [runId]);
      return { status: r.rows[0].status, discoveryDone: r.rows[0].discovery_done };
    },
    async tracked(tn, n) {
      const r = await owner.query(`SELECT datajud_quality, movement_count, source_updated_at FROM tracked_processes WHERE tenant_id=$1 AND process_number=$2`, [TENANT_ID[tn], n]);
      const row = r.rows[0];
      return row ? { quality: row.datajud_quality, movementCount: row.movement_count, sourceUpdatedAt: row.source_updated_at } : null;
    },
    async advance(ms) {
      // mover o relógio para frente equivale a recuar todos os instantes gravados
      for (const sql of [
        "UPDATE collection_runs SET locked_until = locked_until - $1::interval, next_attempt_at = next_attempt_at - $1::interval",
        "UPDATE collection_items SET locked_until = locked_until - $1::interval, next_attempt_at = next_attempt_at - $1::interval",
        "UPDATE tracked_processes SET collected_at = collected_at - $1::interval",
      ]) {
        await owner.query(sql, [shift(ms)]);
      }
    },
    async auditActions() {
      return (await owner.query(`SELECT action FROM audit_events WHERE action LIKE 'collection.%' ORDER BY created_at`)).rows.map((r) => r.action);
    },
    async reset() {
      await owner.query(`DELETE FROM collection_items; DELETE FROM collection_runs; DELETE FROM tracked_processes; DELETE FROM audit_events WHERE action LIKE 'collection.%'`);
    },
    async stop() {
      await Promise.allSettled([owner.end(), app.end(), workerPool.end()]);
      await db.stop();
    },
  };
}

/** Executa o ciclo do orquestrador à mão: contexto → política → registro. */
async function finish(h: Harness, claim: ClaimedItem, result: DatajudResult, opts: { pause?: { mode: "TIMER"; seconds: number } | { mode: "MANUAL" } } = {}) {
  const ctx = await h.store.itemContext(claim.itemId, W);
  const outcome = classifyDatajudResult(result);
  const decision = decideSnapshot(ctx, outcome);
  const retry = outcome.status === "INCOMPLETE" && outcome.retryable ? nextRetry(claim.attempts, RETRY, () => 0.5) : { retry: false as const };
  await h.store.recordOutcome(claim.itemId, W, {
    outcome,
    decision,
    retryDelayMs: retry.retry ? retry.delayMs : null,
    durationMs: 10,
    pause: opts.pause ?? null,
  });
  return { outcome, decision };
}

async function startRun(h: Harness, numbers: (string | { numero: string; ultimaPublicacao?: string })[], tn: "A" | "B" = "A", mode: "FULL" | "INCREMENTAL" = "FULL") {
  const runId = await h.createRun(tn, mode);
  const claimed = (await h.store.claimRun(W, 300))!;
  expect(claimed.runId).toBe(runId);
  await h.store.recordDiscovery(claimed, W, {
    processes: numbers.map((n) => (typeof n === "string" ? { numero: n } : n)),
    state: {},
    done: true,
    refreshHours: 24,
    leaseSeconds: 300,
  });
  return runId;
}

const factories: [string, () => Promise<Harness>][] = [
  ["em memória", memoryHarness],
  ["PostgreSQL (funções definer)", pgHarness],
];

describe.each(factories)("contrato CollectionWorkStore: %s", (_name, factory) => {
  let h: Harness;
  beforeAll(async () => {
    h = await factory();
  }, 180_000);
  afterAll(async () => {
    await h?.stop();
  });
  beforeEach(async () => {
    await h.reset();
  });

  it("descoberta: deduplica, registra inválidos, guarda checkpoint e só libera itens ao concluir", async () => {
    const runId = await h.createRun("A");
    const claimed = (await h.store.claimRun(W, 300))!;
    expect(claimed).toMatchObject({ runId, mode: "FULL", query: QUERY, discoveryState: {} });
    await h.store.recordDiscovery(claimed, W, {
      processes: [{ numero: N(1) }, { numero: N(1) }, { numero: N(2) }, { numero: "12.345-6", invalido: true }],
      state: { proximaPagina: 2 },
      done: false,
      refreshHours: 24,
      leaseSeconds: 300,
    });
    expect(await h.store.claimItem(W, 600)).toBeNull();
    expect((await h.items(runId)).map((i) => [i.processNumber, i.status])).toEqual([
      [N(1), "PENDING"], [N(2), "PENDING"], ["123456", "SKIPPED_INVALID_NUMBER"],
    ]);
    await h.store.recordDiscovery(claimed, W, { processes: [{ numero: N(2) }, { numero: N(3) }], state: {}, done: true, refreshHours: 24, leaseSeconds: 300 });
    expect((await h.items(runId)).filter((i) => i.status === "PENDING")).toHaveLength(3);
    expect(await h.store.claimItem(W, 600)).not.toBeNull();
  });

  it("descoberta interrompida é retomada por outro worker a partir do checkpoint; o antigo perde o direito", async () => {
    await h.createRun("A");
    const first = (await h.store.claimRun("w1", 300))!;
    await h.store.recordDiscovery(first, "w1", { processes: [], state: { proximaPagina: 3 }, done: false, refreshHours: 24, leaseSeconds: 300 });
    expect(await h.store.claimRun("w2", 300)).toBeNull();
    await h.advance(301_000);
    const second = (await h.store.claimRun("w2", 300))!;
    expect(second.discoveryState).toEqual({ proximaPagina: 3 });
    await expect(h.store.recordDiscovery(first, "w1", { processes: [], state: {}, done: true, refreshHours: 24, leaseSeconds: 300 })).rejects.toThrow(/not_owned/);
  });

  it("execuções de tenants diferentes são reivindicadas pela mesma fila, sem misturar dados", async () => {
    const a = await startRun(h, [N(1)], "A");
    const b = await startRun(h, [N(1)], "B");
    const c1 = (await h.store.claimItem(W, 600))!;
    const c2 = (await h.store.claimItem(W, 600))!;
    expect(new Set([c1.runId, c2.runId])).toEqual(new Set([a, b]));
    await finish(h, c1, datajudResult({ numero: N(1) }));
    await finish(h, c2, datajudResult({ numero: N(1), processos: [datajudHit({ movimentos: movimentos(7) })] }));
    const byRun = Object.fromEntries([c1, c2].map((c) => [c.runId, c]));
    expect(byRun[a]).toBeDefined();
    expect((await h.tracked("A", N(1)))?.movementCount).toBe(byRun[a]!.itemId === c1.itemId ? 2 : 7);
    expect((await h.tracked("B", N(1)))?.movementCount).toBe(byRun[b]!.itemId === c1.itemId ? 2 : 7);
    expect([await h.tracked("A", N(1)), await h.tracked("B", N(1))].map((t) => t?.quality)).toEqual(["CONCLUSIVE", "CONCLUSIVE"]);
  });

  it("lease de item vencido devolve o item (tentativa contada) e o dono antigo é recusado", async () => {
    await startRun(h, [N(1)]);
    const first = (await h.store.claimItem("w1", 600))!;
    expect(first.attempts).toBe(1);
    expect(await h.store.claimItem("w2", 600)).toBeNull();
    await h.advance(601_000);
    const second = (await h.store.claimItem("w2", 600))!;
    expect([second.itemId, second.attempts]).toEqual([first.itemId, 2]);
    await expect(h.store.itemContext(first.itemId, "w1")).rejects.toThrow(/not_owned/);
  });

  it("encerramento limpo devolve o item sem consumir tentativa", async () => {
    await startRun(h, [N(1)]);
    const c = (await h.store.claimItem(W, 600))!;
    await h.store.releaseItem(c.itemId, W);
    const again = (await h.store.claimItem(W, 600))!;
    expect([again.itemId, again.attempts]).toEqual([c.itemId, 1]);
  });

  it("resultados mistos: nenhum processo some e o resumo da execução fecha com auditoria", async () => {
    const runId = await startRun(h, Array.from({ length: 8 }, (_, i) => N(i + 1)));
    const plan: DatajudResult[] = [
      datajudResult(),
      datajudResult({ processos: [], total: 0 }),
      datajudResult({ processos: [datajudHit({ nivelSigilo: 2 })] }),
      datajudResult({ failure: "BAD_REQUEST" }),
      datajudResult({ failure: "TIMEOUT" }),
      datajudResult({ failure: "TIMEOUT" }),
      datajudResult({ failure: "TIMEOUT" }),
      datajudResult(),
    ];
    for (let i = 0; i < 8; i += 1) {
      const c = (await h.store.claimItem(W, 600))!;
      await finish(h, c, plan[Number(c.processNumber)  - 1]!);
    }
    // 3 itens INCOMPLETE aguardam nova tentativa: a execução segue aberta
    expect((await h.run(runId)).status).toBe("RUNNING");
    for (let round = 0; round < 4; round += 1) {
      await h.advance(120_000);
      for (;;) {
        const c = await h.store.claimItem(W, 600);
        if (!c) break;
        await finish(h, c, datajudResult({ failure: "TIMEOUT" }));
      }
    }
    const items = await h.items(runId);
    expect(items).toHaveLength(8);
    const counts = items.reduce<Record<string, number>>((m, i) => ({ ...m, [i.status]: (m[i.status] ?? 0) + 1 }), {});
    expect(counts).toEqual({ CONCLUSIVE_DATA: 2, CONCLUSIVE_NOT_FOUND: 1, SKIPPED_SIGILO: 1, FAILED_PERMANENT: 1, INCOMPLETE: 3 });
    expect(items.filter((i) => i.status === "INCOMPLETE").every((i) => i.attempts === RETRY.maxAttempts)).toBe(true);
    expect((await h.run(runId)).status).toBe("COMPLETED_WITH_GAPS");
    expect(await h.auditActions()).toEqual(["collection.run.finished"]);
  });

  it("sigilo: registro sigiloso fica sem movimentos persistidos", async () => {
    await startRun(h, [N(1)]);
    const c = (await h.store.claimItem(W, 600))!;
    await finish(h, c, datajudResult({ processos: [datajudHit({ nivelSigilo: 1 })] }));
    expect(await h.tracked("A", N(1))).toMatchObject({ quality: "CONCLUSIVE", movementCount: 0 });
  });

  describe("o último resultado conclusivo nunca é degradado", () => {
    async function seedConclusive(movs = 5) {
      await startRun(h, [N(1)]);
      const c = (await h.store.claimItem(W, 600))!;
      await finish(h, c, datajudResult({ processos: [datajudHit({ movimentos: movimentos(movs) })] }));
      expect(await h.tracked("A", N(1))).toMatchObject({ quality: "CONCLUSIVE", movementCount: movs });
    }
    const degraders: [string, () => DatajudResult][] = [
      ["falha de timeout", () => datajudResult({ failure: "TIMEOUT" })],
      ["429", () => datajudResult({ failure: "RATE_LIMITED" })],
      ["partição rejeitada sem dados", () => datajudResult({ processos: [], total: 0, parcial: PARTIAL_SHARDS })],
      ["parcial com mais movimentos", () => datajudResult({ processos: [datajudHit({ movimentos: movimentos(50) })], parcial: PARTIAL_SHARDS })],
      ["resposta vazia conclusiva", () => datajudResult({ processos: [], total: 0 })],
      ["fonte com data de atualização mais antiga", () => datajudResult({ processos: [datajudHit({ movimentos: movimentos(1), dataHoraUltimaAtualizacao: "2020-01-01T00:00:00.000Z" })] })],
    ];
    it.each(degraders)("em nova coleta, %s preserva o snapshot", async (_n, make) => {
      await seedConclusive(5);
      const before = await h.tracked("A", N(1));
      const run2 = await startRun(h, [N(1)]);
      const c = (await h.store.claimItem(W, 600))!;
      await finish(h, c, make());
      expect(await h.tracked("A", N(1))).toEqual(before);
      expect((await h.items(run2))[0]!.status).not.toBe("PENDING");
    });

    it("conclusivo mais novo substitui; mesma data só renova", async () => {
      await seedConclusive(5);
      await startRun(h, [N(1)]);
      const c = (await h.store.claimItem(W, 600))!;
      await finish(h, c, datajudResult({ processos: [datajudHit({ movimentos: movimentos(9), dataHoraUltimaAtualizacao: "2026-11-01T00:00:00.000Z" })] }));
      expect(await h.tracked("A", N(1))).toMatchObject({ quality: "CONCLUSIVE", movementCount: 9, sourceUpdatedAt: "2026-11-01T00:00:00.000Z" });
      await startRun(h, [N(1)]);
      const c2 = (await h.store.claimItem(W, 600))!;
      const r = await finish(h, c2, datajudResult({ processos: [datajudHit({ movimentos: movimentos(3), dataHoraUltimaAtualizacao: "2026-11-01T00:00:00.000Z" })] }));
      expect(r.decision.action).toBe("TOUCH");
      expect((await h.tracked("A", N(1)))?.movementCount).toBe(9);
    });

    it("parcial sem snapshot é guardado e depois trocado por conclusivo", async () => {
      await startRun(h, [N(1)]);
      const c = (await h.store.claimItem(W, 600))!;
      await finish(h, c, datajudResult({ processos: [datajudHit({ movimentos: movimentos(3) })], parcial: PARTIAL_SHARDS }));
      expect(await h.tracked("A", N(1))).toMatchObject({ quality: "PARTIAL", movementCount: 3 });
      await h.advance(120_000);
      const c2 = (await h.store.claimItem(W, 600))!;
      await finish(h, c2, datajudResult({ processos: [datajudHit({ movimentos: movimentos(6) })] }));
      expect(await h.tracked("A", N(1))).toMatchObject({ quality: "CONCLUSIVE", movementCount: 6 });
    });

    it("trava final no armazenamento: mesmo uma decisão REPLACE forçada não degrada o conclusivo", async () => {
      await seedConclusive(5);
      const run2 = await startRun(h, [N(1)]);
      const c = (await h.store.claimItem(W, 600))!;
      const outcome = classifyDatajudResult(datajudResult({ processos: [], total: 0 }));
      await h.store.recordOutcome(c.itemId, W, {
        outcome,
        decision: { action: "REPLACE", reason: "forçado", anomaly: null },
        retryDelayMs: null,
        durationMs: 1,
        pause: null,
      });
      expect(await h.tracked("A", N(1))).toMatchObject({ quality: "CONCLUSIVE", movementCount: 5 });
      expect((await h.items(run2))[0]!.anomaly).toBe("DB_GUARD_KEEP");
    });
  });

  it("pausa por tempo bloqueia a fila e retoma sozinha ao vencer", async () => {
    const runId = await startRun(h, [N(1), N(2)]);
    const c1 = (await h.store.claimItem(W, 600))!;
    await finish(h, c1, datajudResult({ failure: "TIMEOUT" }), { pause: { mode: "TIMER", seconds: 300 } });
    expect((await h.run(runId)).status).toBe("PAUSED");
    expect(await h.store.claimItem(W, 600)).toBeNull();
    await h.advance(301_000);
    expect(await h.store.claimItem(W, 600)).not.toBeNull();
    expect((await h.run(runId)).status).toBe("RUNNING");
  });

  it("pausa manual (credencial recusada) não retoma sozinha, por mais que o tempo passe", async () => {
    const runId = await startRun(h, [N(1), N(2)]);
    const c1 = (await h.store.claimItem(W, 600))!;
    await finish(h, c1, datajudResult({ failure: "UNAUTHORIZED" }), { pause: { mode: "MANUAL" } });
    expect((await h.run(runId)).status).toBe("PAUSED");
    await h.advance(10 * 3_600_000);
    expect(await h.store.claimItem(W, 600)).toBeNull();
    expect((await h.run(runId)).status).toBe("PAUSED");
    expect((await h.items(runId)).map((i) => i.status)).toEqual(["FAILED_PERMANENT", "PENDING"]);
  });

  it("coleta incremental enfileira só o que não tem resultado recente ou tem publicação nova", async () => {
    await startRun(h, [N(1), N(2), N(3), N(4)]);
    const plan = [datajudResult(), datajudResult(), datajudResult({ failure: "BAD_REQUEST" }), datajudResult({ processos: [], total: 0 })];
    for (let i = 0; i < 4; i += 1) {
      const c = (await h.store.claimItem(W, 600))!;
      await finish(h, c, plan[Number(c.processNumber) - 1]!);
    }
    const queued = async (runId: string) => (await h.items(runId)).filter((i) => i.status === "PENDING").map((i) => i.processNumber);

    const inc1 = await startRun(h, [N(1), N(2), N(3), N(4)], "A", "INCREMENTAL");
    expect(await queued(inc1)).toEqual([N(3)]);
    const c = (await h.store.claimItem(W, 600))!;
    await finish(h, c, datajudResult({ failure: "BAD_REQUEST" }));

    const inc2 = await startRun(h, [{ numero: N(1), ultimaPublicacao: "2999-01-01" }, N(2), N(3), N(4)], "A", "INCREMENTAL");
    expect(await queued(inc2)).toEqual([N(1), N(3)]);
    for (let i = 0; i < 2; i += 1) {
      const x = (await h.store.claimItem(W, 600))!;
      await finish(h, x, datajudResult({ failure: "BAD_REQUEST" }));
    }

    await h.advance(30 * 3_600_000);
    const inc3 = await startRun(h, [N(1), N(2), N(3), N(4)], "A", "INCREMENTAL");
    expect(await queued(inc3)).toEqual([N(1), N(2), N(3), N(4)]);
  });

  it("falha da execução fica registrada e libera nova coleta", async () => {
    const runId = await h.createRun("A");
    const claimed = (await h.store.claimRun(W, 300))!;
    await h.store.failRun(claimed.runId, W, "DJEN_INDISPONIVEL");
    expect((await h.run(runId)).status).toBe("FAILED");
    expect(await h.auditActions()).toEqual(["collection.run.failed"]);
    await expect(h.store.failRun(claimed.runId, "outro", "x")).rejects.toThrow(/not_owned/);
  });
});
