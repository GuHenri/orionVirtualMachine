import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { CollectionOrchestrator, type LogFn } from "../src/modules/legal-integrations/collection/collection.orchestrator";
import { CollectionRunsRepository } from "../src/modules/legal-integrations/collection/collection-runs.repository";
import { datajudHit, datajudResult } from "../src/modules/legal-integrations/collection/collection.fixtures";
import { DjenDiscoverySource } from "../src/modules/legal-integrations/collection/discovery.djen";
import { PgCollectionWorkStore } from "../src/modules/legal-integrations/collection/pg-collection.store";
import { DatajudClient, type DatajudResult } from "../src/modules/legal-integrations/datajud.client";
import { DjenClient } from "../src/modules/legal-integrations/djen.client";
import type { LabConfig } from "../src/modules/legal-integrations/lab.config";

/** 100% sintético e sem rede: DJEN e DataJud simulados; PostgreSQL descartável com role juridico_worker. */
const cnj = (seq: number) => `${String(seq).padStart(7, "0")}002026807${"0001"}`;
const cnjFormatted = (seq: number) => `${String(seq).padStart(7, "0")}-00.2026.8.07.0001`;
const OAB = { numeroOab: "00000", ufOab: "DF" };

const lab: LabConfig = {
  enabled: true, datajudApiKey: "k", datajudUrl: "https://x.invalid/_search", datajudTimeoutMs: 60_000, jurisprudenciaUrl: "https://x.invalid",
  jurisprudenciaTimeoutMs: 1000, djenUrl: "https://djen.invalid/api/v1/comunicacao", djenTimeoutMs: 5_000, maxRetries: 0,
  datajudIncompleteRetries: 0, datajudRetryDelayMs: 0, datajudTotalBudgetMs: 180_000,
};

function bigBody(numero: string, movs: number): string {
  const movimentos = Array.from({ length: movs }, (_, i) => ({
    codigo: 100 + (i % 50), nome: `Movimento sintetico ${i}`, dataHora: `2026-03-${String((i % 27) + 1).padStart(2, "0")}T10:00:00.000Z`,
    complementosTabelados: [{ codigo: 2, descricao: "tipo_de_distribuicao", valor: 1, nome: "sorteio" }], orgaoJulgador: { codigo: 7, nome: "Vara Sintetica" },
  }));
  return JSON.stringify({
    took: 5, timed_out: false, _shards: { total: 3, successful: 3, skipped: 0, failed: 0 },
    hits: { total: { value: 1 }, hits: [{ _source: { id: "i", numeroProcesso: numero, tribunal: "TJDFT", grau: "G1", nivelSigilo: 0, classe: { codigo: 1, nome: "C" }, orgaoJulgador: { codigo: 7, nome: "V" }, "@timestamp": "2026-10-02T00:00:00.000Z", dataHoraUltimaAtualizacao: "2026-10-01T00:00:00.000Z", movimentos } }] },
  });
}

describe("coleta: processos grandes, retomada por número normalizado e Retry-After (PostgreSQL descartável)", () => {
  let db: ScratchDb;
  let owner: pg.Client;
  let appPool: pg.Pool;
  let workerPool: pg.Pool;

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    appPool = new pg.Pool({ connectionString: db.appUrl, max: 2 });
    workerPool = new pg.Pool({ connectionString: db.workerUrl, max: 2 });
  }, 180_000);
  afterAll(async () => {
    await Promise.allSettled([owner?.end(), appPool?.end(), workerPool?.end()]);
    await db?.stop();
  });

  async function tenant() {
    const id = randomUUID();
    await owner.query(`INSERT INTO tenants (id, slug, name) VALUES ($1,$2,'T')`, [id, `t-${id.slice(0, 8)}`]);
    return id;
  }
  const start = (t: string, modo: "FULL" | "INCREMENTAL" = "FULL") =>
    new CollectionRunsRepository(appPool).start({ tenantId: t, userId: undefined as unknown as string }, { ...OAB, modo, itensPorPagina: 100 });
  const clock = { now: () => Date.now(), sleep: async () => undefined };
  const logs: { event: string; meta: Record<string, unknown> }[] = [];
  const log: LogFn = (_l, event, meta) => void logs.push({ event, meta });

  describe("processos grandes (>= 1.000 movimentações)", () => {
    for (const movs of [1_000, 2_500, 5_000]) {
      it(`${movs} movimentos: persiste tudo, sem copias do corpo bruto e dentro de um tempo razoavel`, async () => {
        const t = await tenant();
        const text = bigBody(cnj(1), movs);
        const client = new DatajudClient(lab, (async () => new Response(text, { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch);
        let last: DatajudResult | undefined;
        const orch = new CollectionOrchestrator({
          store: new PgCollectionWorkStore(workerPool), workerId: "w", clock, log,
          datajud: { async searchByNumber(n) { return (last = await client.searchByNumber(n)); } },
          discovery: { fetchPage: async () => ({ processes: [{ numero: cnj(1), ultimaPublicacao: "2026-11-01" }], descartados: 0, totalNaFonte: 1, totalTruncado: false, proximaPagina: null, janelaEsgotada: false, failure: null }) },
          config: { datajudMinIntervalMs: 0, discoveryMinIntervalMs: 0 },
        });
        await start(t);
        const t0 = performance.now();
        await orch.runUntilIdle();
        const ms = performance.now() - t0;

        const row = (await owner.query(`SELECT movement_count, datajud_quality, pg_column_size(snapshot) AS bytes, jsonb_array_length(snapshot->0->'movimentos') AS n, (snapshot::text LIKE '%"raw"%') AS tem_raw FROM tracked_processes WHERE tenant_id=$1`, [t])).rows[0];
        expect(row.datajud_quality).toBe("CONCLUSIVE");
        expect(row.movement_count).toBe(movs);
        expect(row.n).toBe(movs);
        expect(row.tem_raw).toBe(false);
        // o corpo bruto não é retido: nem texto, nem "raw" duplicado no snapshot
        expect(last!.upstream.rawText).toBe("");
        expect(row.bytes).toBeLessThan(Buffer.byteLength(text) * 2); // snapshot normalizado, comprimido (TOAST), não maior que 2x a resposta
        expect(ms).toBeLessThan(15_000);
        const rec = logs.filter((l) => l.event === "collection.item.recorded").at(-1)!;
        expect(rec.meta).toMatchObject({ httpRequests: 1, reconsultas: 0, budgetExhausted: false });
      }, 60_000);
    }
  });

  describe("retomada por número CNJ normalizado (nunca por posição na lista do DJEN)", () => {
    const djenSource = (items: { n: string }[]) => {
      const f = (async () => new Response(JSON.stringify({ count: items.length, items: items.map((x, i) => ({ id: i, numero_processo: x.n, siglaTribunal: "TJDFT", data_disponibilizacao: "2026-11-01" })) }), { status: 200, headers: { "x-ratelimit-limit": "20", "x-ratelimit-remaining": "19" } })) as typeof fetch;
      return new DjenDiscoverySource(new DjenClient(lab, f));
    };
    const spy = () => {
      const counts = new Map<string, number>();
      const source = (answer: (n: string) => DatajudResult) => ({ async searchByNumber(n: string) { counts.set(n, (counts.get(n) ?? 0) + 1); return answer(n); } });
      return { counts, source };
    };
    const found = (n: string) => datajudResult({ processos: [datajudHit({ numeroProcesso: n })], numero: n });
    const absent = (n: string) => datajudResult({ processos: [], total: 0, numero: n });

    it("execução interrompida e retomada: nenhum processo já consultado é consultado de novo, mesmo com a lista reordenada e formatada de outro jeito", async () => {
      const t = await tenant();
      const s = spy();
      const answer = (n: string) => (n === cnj(3) ? absent(n) : found(n));
      const first = new CollectionOrchestrator({
        store: new PgCollectionWorkStore(workerPool), workerId: "w1", clock, datajud: s.source(answer),
        discovery: djenSource([1, 2, 3, 4, 5, 6].map((i) => ({ n: cnj(i) }))), config: { datajudMinIntervalMs: 0, discoveryMinIntervalMs: 0 },
      });
      await start(t);
      await first.runOnce(); // descoberta
      for (let i = 0; i < 3; i += 1) await first.runOnce(); // 3 itens e "queda"
      expect([...s.counts.keys()]).toHaveLength(3);

      // reinício: novo worker, MESMA execução; a descoberta não se repete e os 3 primeiros não voltam
      const second = new CollectionOrchestrator({
        store: new PgCollectionWorkStore(workerPool), workerId: "w2", clock, datajud: s.source(answer),
        discovery: djenSource([]), config: { datajudMinIntervalMs: 0, discoveryMinIntervalMs: 0 },
      });
      await owner.query(`UPDATE collection_items SET locked_until = now() - interval '1 second' WHERE tenant_id=$1 AND status='RUNNING'`, [t]);
      await second.runUntilIdle();
      expect(s.counts.size).toBe(6);
      expect([...s.counts.values()].every((c) => c === 1)).toBe(true);

      // NOVA execução incremental: lista do DJEN em OUTRA ordem, com formatação CNJ e 2 processos novos no topo
      const reordered = [cnjFormatted(900), cnjFormatted(901), ...[6, 5, 4, 3, 2, 1].map(cnjFormatted), cnjFormatted(1)]; // inclui duplicata
      const third = new CollectionOrchestrator({
        store: new PgCollectionWorkStore(workerPool), workerId: "w3", clock, datajud: s.source(answer),
        discovery: djenSource(reordered.map((n) => ({ n }))), config: { datajudMinIntervalMs: 0, discoveryMinIntervalMs: 0 },
      });
      await start(t, "INCREMENTAL");
      await third.runUntilIdle();
      expect(s.counts.get(cnj(900))).toBe(1);
      expect(s.counts.get(cnj(901))).toBe(1);
      for (let i = 1; i <= 6; i += 1) expect(s.counts.get(cnj(i))).toBe(1); // inclusive o ausente (3): não se força recuperação
      const tracked = (await owner.query(`SELECT count(*)::int n FROM tracked_processes WHERE tenant_id=$1`, [t])).rows[0].n;
      expect(tracked).toBe(8);
    }, 60_000);

    it("o resultado incompleto de uma execução anterior (sem dados) é reconsultado na seguinte; o conclusivo e o ausente não", async () => {
      const t = await tenant();
      const s = spy();
      let phase = 1;
      const answer = (n: string): DatajudResult => (phase === 1 && n === cnj(12) ? datajudResult({ failure: "TIMEOUT", numero: n }) : n === cnj(11) ? absent(n) : found(n));
      const mk = (id: string, items: number[]) =>
        new CollectionOrchestrator({ store: new PgCollectionWorkStore(workerPool), workerId: id, clock, datajud: s.source(answer), discovery: djenSource(items.map((i) => ({ n: cnj(i) }))), config: { datajudMinIntervalMs: 0, discoveryMinIntervalMs: 0, itemRetry: { baseMs: 1_000, maxMs: 1_000, maxAttempts: 1 } } });
      await start(t);
      await mk("a", [10, 11, 12]).runUntilIdle();
      expect([s.counts.get(cnj(10)), s.counts.get(cnj(11)), s.counts.get(cnj(12))]).toEqual([1, 1, 1]);
      await owner.query(`UPDATE collection_runs SET status='COMPLETED', finished_at=now(), query='{}'::jsonb WHERE tenant_id=$1 AND status NOT IN ('COMPLETED','COMPLETED_WITH_GAPS','FAILED','CANCELLED')`, [t]);
      phase = 2;
      await start(t, "INCREMENTAL");
      await mk("b", [12, 11, 10]).runUntilIdle(); // outra ordem
      expect([s.counts.get(cnj(10)), s.counts.get(cnj(11)), s.counts.get(cnj(12))]).toEqual([1, 1, 2]);
    }, 60_000);
  });

  describe("Retry-After no PostgreSQL", () => {
    it("pausa a execução e agenda o item no mínimo pelo tempo pedido pela fonte", async () => {
      const t = await tenant();
      const r = datajudResult({ failure: "RATE_LIMITED", numero: cnj(1) });
      r.upstream.httpStatus = 429;
      r.upstream.retryAfterMs = 1_200_000; // 20 min
      const orch = new CollectionOrchestrator({
        store: new PgCollectionWorkStore(workerPool), workerId: "w", clock, datajud: { searchByNumber: async () => r },
        discovery: { fetchPage: async () => ({ processes: [{ numero: cnj(1), ultimaPublicacao: "2026-11-01" }, { numero: cnj(2), ultimaPublicacao: "2026-11-01" }], descartados: 0, totalNaFonte: 2, totalTruncado: false, proximaPagina: null, janelaEsgotada: false, failure: null }) },
        config: { datajudMinIntervalMs: 0, discoveryMinIntervalMs: 0 },
      });
      await start(t);
      await orch.runUntilIdle();
      const run = (await owner.query(`SELECT status, extract(epoch FROM (next_attempt_at - now()))::int AS s FROM collection_runs WHERE tenant_id=$1`, [t])).rows[0];
      expect(run.status).toBe("PAUSED");
      expect(run.s).toBeGreaterThanOrEqual(1_190); // cooldown padrão é 300 s
      const item = (await owner.query(`SELECT extract(epoch FROM (next_attempt_at - now()))::int AS s FROM collection_items WHERE tenant_id=$1 AND status='INCOMPLETE'`, [t])).rows[0];
      expect(item.s).toBeGreaterThanOrEqual(1_190);
      expect((await owner.query(`SELECT count(*)::int n FROM collection_items WHERE tenant_id=$1 AND status='PENDING'`, [t])).rows[0].n).toBe(1); // o outro item não foi consultado
    }, 60_000);
  });
});
