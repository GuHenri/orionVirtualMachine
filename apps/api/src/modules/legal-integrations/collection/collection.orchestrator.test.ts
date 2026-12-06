import { describe, expect, it } from "vitest";
import { LabNotConfiguredError, type DatajudResult } from "../datajud.client";
import { CollectionOrchestrator, type CollectionConfig, type LogFn, type ProcessDetailSource } from "./collection.orchestrator";
import { datajudHit, datajudResult, movimentos, PARTIAL_SHARDS } from "./collection.fixtures";
import type { CollectionQuery, DiscoveryPage, ProcessDiscoverySource } from "./collection.ports";
import { InMemoryCollectionWorkStore } from "./in-memory-collection.store";
import type { UpstreamFailureCode } from "../upstream-http";

const N = (i: number) => String(i).padStart(20, "0");
const OAB = "12345";
const QUERY: CollectionQuery = { numeroOab: OAB, ufOab: "DF", itensPorPagina: 100 };
const TENANT = "tenant-A";

function makeClock() {
  let t = 1_000_000_000_000;
  return { now: () => t, sleep: async (ms: number) => void (t += ms), advance: (ms: number) => void (t += ms) };
}
type FakeClock = ReturnType<typeof makeClock>;

/** DataJud roteirizado: registra início/fim e a concorrência máxima de cada chamada. */
class ScriptedDatajud implements ProcessDetailSource {
  calls: { numero: string; startedAt: number }[] = [];
  inFlight = 0;
  maxInFlight = 0;
  constructor(
    private readonly clock: FakeClock,
    private readonly answer: (numero: string, attempt: number) => DatajudResult | Error,
    private readonly callMs = 30_000,
  ) {}
  async searchByNumber(numero: string): Promise<DatajudResult> {
    const attempt = this.calls.filter((c) => c.numero === numero).length + 1;
    this.calls.push({ numero, startedAt: this.clock.now() });
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    await Promise.resolve();
    this.clock.advance(this.callMs);
    this.inFlight -= 1;
    const r = this.answer(numero, attempt);
    if (r instanceof Error) throw r;
    return r;
  }
  count(numero: string): number {
    return this.calls.filter((c) => c.numero === numero).length;
  }
}

class ScriptedDiscovery implements ProcessDiscoverySource {
  fetched: number[] = [];
  failures: { pagina: number; times: number; code: string; retryable: boolean }[] = [];
  exhaustWindowAfter: number | null = null;
  constructor(private readonly pages: string[][]) {}
  async fetchPage(_q: CollectionQuery, pagina: number): Promise<DiscoveryPage> {
    this.fetched.push(pagina);
    const f = this.failures.find((x) => x.pagina === pagina && x.times > 0);
    if (f) {
      f.times -= 1;
      return { processes: [], descartados: 0, totalNaFonte: null, totalTruncado: false, proximaPagina: pagina, janelaEsgotada: false, failure: { code: f.code, retryable: f.retryable } };
    }
    const numbers = this.pages[pagina - 1] ?? [];
    return {
      processes: numbers.map((numero) => ({ numero, ultimaPublicacao: "2026-11-01" })),
      descartados: 0,
      totalNaFonte: this.pages.flat().length,
      totalTruncado: false,
      proximaPagina: pagina < this.pages.length ? pagina + 1 : null,
      janelaEsgotada: this.exhaustWindowAfter === pagina,
      failure: null,
    };
  }
}

function pagesOf(total: number, size = 20): string[][] {
  const all = Array.from({ length: total }, (_, i) => N(i + 1));
  return Array.from({ length: Math.ceil(total / size) }, (_, i) => all.slice(i * size, (i + 1) * size));
}

function build(opts: {
  total?: number;
  answer?: (n: string, attempt: number) => DatajudResult | Error;
  config?: Partial<CollectionConfig>;
  store?: InMemoryCollectionWorkStore;
  clock?: FakeClock;
  workerId?: string;
  log?: LogFn;
  isStopping?: () => boolean;
  callMs?: number;
  pages?: string[][];
}) {
  const clock = opts.clock ?? makeClock();
  const store = opts.store ?? new InMemoryCollectionWorkStore(clock);
  const datajud = new ScriptedDatajud(clock, opts.answer ?? (() => datajudResult()), opts.callMs);
  const discovery = new ScriptedDiscovery(opts.pages ?? pagesOf(opts.total ?? 78));
  const orch = new CollectionOrchestrator({
    store, datajud, discovery, clock, random: () => 0.5, workerId: opts.workerId ?? "w1", config: opts.config, log: opts.log, isStopping: opts.isStopping,
  });
  return { clock, store, datajud, discovery, orch };
}

/** O que o worker faz: processa, dorme quando ocioso e repete até a execução fechar (ou estourar o limite). */
async function drain(w: ReturnType<typeof build>, runId: string, stepMs = 60_000, maxSteps = 400) {
  for (let i = 0; i < maxSteps; i += 1) {
    await w.orch.runUntilIdle();
    const status = w.store.runs.get(runId)!.status;
    if (status === "COMPLETED" || status === "COMPLETED_WITH_GAPS" || status === "FAILED") return status;
    if (status === "PAUSED" && w.store.runs.get(runId)!.nextAttemptAt === null) return status;
    w.clock.advance(stepMs);
  }
  throw new Error("drain: não convergiu");
}

const statusCounts = (store: InMemoryCollectionWorkStore, runId: string) =>
  [...store.items.values()].filter((i) => i.runId === runId).reduce<Record<string, number>>((m, i) => ({ ...m, [i.status]: (m[i.status] ?? 0) + 1 }), {});

describe("CollectionOrchestrator", () => {
  it("78 processos com resultados mistos: nenhum some, ausência não vira erro e a execução fecha com lacunas explícitas", async () => {
    const n = (s: string) => Number(s);
    const answer = (numero: string) => {
      const i = n(numero);
      if (i <= 40) return datajudResult({ numero, processos: [datajudHit({ numeroProcesso: numero, movimentos: movimentos(3) })] });
      if (i <= 60) return datajudResult({ processos: [], total: 0 });
      if (i <= 65) return datajudResult({ processos: [datajudHit({ numeroProcesso: numero, nivelSigilo: 2 })] });
      if (i <= 70) return datajudResult({ failure: "BAD_REQUEST" });
      return datajudResult({ failure: "TIMEOUT" });
    };
    const w = build({ answer });
    const runId = w.store.createRun(TENANT, QUERY);
    const final = await drain(w, runId, 300_000);

    expect(final).toBe("COMPLETED_WITH_GAPS");
    expect(w.discovery.fetched).toEqual([1, 2, 3, 4]);
    const counts = statusCounts(w.store, runId);
    expect(counts).toEqual({ CONCLUSIVE_DATA: 40, CONCLUSIVE_NOT_FOUND: 20, SKIPPED_SIGILO: 5, FAILED_PERMANENT: 5, INCOMPLETE: 8 });
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(78);
    // conclusivos e permanentes são consultados uma única vez; instáveis esgotam as tentativas
    for (let i = 1; i <= 70; i += 1) expect(w.datajud.count(N(i))).toBe(1);
    for (let i = 71; i <= 78; i += 1) expect(w.datajud.count(N(i))).toBe(4);
    expect(w.datajud.maxInFlight).toBe(1);
    // sigilo: sem movimentos persistidos
    expect(w.store.tracked.get(`${TENANT}|${N(61)}`)).toMatchObject({ quality: "CONCLUSIVE", movementCount: 0 });
    expect(w.store.tracked.get(`${TENANT}|${N(1)}`)).toMatchObject({ quality: "CONCLUSIVE", movementCount: 3 });
    expect(w.store.tracked.get(`${TENANT}|${N(41)}`)).toMatchObject({ quality: "NOT_FOUND" });
    expect(w.store.tracked.get(`${TENANT}|${N(71)}`)).toMatchObject({ quality: "NONE", lastItemStatus: "INCOMPLETE" });
    expect(w.store.audit.map((a) => a.action)).toEqual(["collection.run.finished"]);
  });

  it("respeita o intervalo mínimo entre consultas (fim de uma até o início da próxima)", async () => {
    const w = build({ total: 6, config: { datajudMinIntervalMs: 5_000 }, callMs: 1_000 });
    const runId = w.store.createRun(TENANT, QUERY);
    await drain(w, runId);
    const starts = w.datajud.calls.map((c) => c.startedAt);
    expect(starts).toHaveLength(6);
    for (let i = 1; i < starts.length; i += 1) expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(5_000 + 1_000);
  });

  it("queda no meio: outro worker retoma só o que faltou e não refaz conclusivos", async () => {
    const clock = makeClock();
    const store = new InMemoryCollectionWorkStore(clock);
    const a = build({ total: 12, clock, store, workerId: "w1" });
    const runId = store.createRun(TENANT, QUERY);
    expect(await a.orch.runOnce()).toBe("discovery");
    for (let i = 0; i < 5; i += 1) expect(await a.orch.runOnce()).toBe("item");
    // o processo cai com um item reivindicado e nunca registrado
    const orphan = (await store.claimItem("w1", 600))!;
    expect(a.datajud.calls).toHaveLength(5);

    clock.advance(601_000);
    const b = build({ total: 12, clock, store, workerId: "w2" });
    const final = await drain(b, runId);
    expect(final).toBe("COMPLETED");
    expect(b.datajud.calls).toHaveLength(7);
    expect(b.datajud.calls.map((c) => c.numero)).not.toContain(N(1));
    expect(store.items.get(orphan.itemId)!.attempts).toBe(2);
    expect(statusCounts(store, runId)).toEqual({ CONCLUSIVE_DATA: 12 });
  });

  it("disjuntor: 3 falhas transitórias seguidas pausam a execução e ela só retoma depois do tempo", async () => {
    const w = build({ total: 6, answer: () => datajudResult({ failure: "TIMEOUT" }), config: { breaker: { failureThreshold: 3, cooldownMs: 300_000, maxCooldownMs: 3_600_000 } } });
    const runId = w.store.createRun(TENANT, QUERY);
    await w.orch.runUntilIdle();
    expect(w.datajud.calls).toHaveLength(3);
    const run = w.store.runs.get(runId)!;
    expect([run.status, run.pauseReason]).toEqual(["PAUSED", "TIMEOUT"]);
    await w.orch.runUntilIdle();
    expect(w.datajud.calls).toHaveLength(3);
    w.clock.advance(250_000);
    await w.orch.runUntilIdle();
    expect(w.datajud.calls).toHaveLength(3); // ainda dentro do cooldown de 300 s
    w.clock.advance(60_000);
    await w.orch.runUntilIdle();
    expect(w.datajud.calls.length).toBeGreaterThan(3);
  });

  it("429 abre o disjuntor de imediato, e a espera dobra se a instabilidade continua", async () => {
    const w = build({ total: 6, answer: () => datajudResult({ failure: "RATE_LIMITED" }) });
    const runId = w.store.createRun(TENANT, QUERY);
    await w.orch.runUntilIdle();
    expect(w.datajud.calls).toHaveLength(1);
    const first = w.store.runs.get(runId)!;
    expect(first.status).toBe("PAUSED");
    const firstWait = first.nextAttemptAt! - w.clock.now();
    w.clock.advance(firstWait + 1_000);
    await w.orch.runUntilIdle();
    expect(w.datajud.calls).toHaveLength(2);
    const secondWait = w.store.runs.get(runId)!.nextAttemptAt! - w.clock.now();
    expect(secondWait).toBeGreaterThan(firstWait * 1.5);
  });

  it("credencial recusada (401) pausa a execução para ação humana e nada mais é consultado", async () => {
    const w = build({ total: 5, answer: () => datajudResult({ failure: "UNAUTHORIZED" }) });
    const runId = w.store.createRun(TENANT, QUERY);
    await w.orch.runUntilIdle();
    expect(w.datajud.calls).toHaveLength(1);
    const run = w.store.runs.get(runId)!;
    expect([run.status, run.nextAttemptAt, run.pauseReason]).toEqual(["PAUSED", null, "UNAUTHORIZED"]);
    w.clock.advance(24 * 3_600_000);
    await w.orch.runUntilIdle();
    expect(w.datajud.calls).toHaveLength(1);
  });

  it("chave do DataJud ausente devolve o item sem gastar tentativa e interrompe o laço", async () => {
    const w = build({ total: 2, answer: () => new LabNotConfiguredError("sem chave") });
    const runId = w.store.createRun(TENANT, QUERY);
    await w.orch.runOnce();
    await expect(w.orch.runOnce()).rejects.toThrow(LabNotConfiguredError);
    const items = [...w.store.items.values()].filter((i) => i.runId === runId);
    expect(items.map((i) => [i.status, i.attempts])).toEqual([["PENDING", 0], ["PENDING", 0]]);
  });

  it("erro inesperado não derruba a coleta: o item fica INCOMPLETE e retentável", async () => {
    const w = build({ total: 2, answer: (n, attempt) => (n === N(1) && attempt === 1 ? new Error("bug") : datajudResult()) });
    const runId = w.store.createRun(TENANT, QUERY);
    await drain(w, runId);
    expect(w.store.runs.get(runId)!.status).toBe("COMPLETED");
    expect(w.datajud.count(N(1))).toBe(2);
  });

  describe("descoberta no DJEN", () => {
    it("falha transitória pausa e retoma da mesma página, sem reler as anteriores", async () => {
      const w = build({ total: 78 });
      w.discovery.failures.push({ pagina: 3, times: 1, code: "TIMEOUT", retryable: true });
      const runId = w.store.createRun(TENANT, QUERY);
      expect(await w.orch.runOnce()).toBe("discovery");
      const run = w.store.runs.get(runId)!;
      expect([run.status, run.pauseReason]).toEqual(["PAUSED", "DJEN_TIMEOUT"]);
      expect(run.discoveryState).toMatchObject({ proximaPagina: 3, falhas: 1, paginasConsultadas: 2 });
      expect([...w.store.items.values()]).toHaveLength(40);
      w.clock.advance(121_000);
      await w.orch.runOnce();
      expect(w.discovery.fetched).toEqual([1, 2, 3, 3, 4]);
      expect(w.store.runs.get(runId)!.discoveryDone).toBe(true);
      expect([...w.store.items.values()]).toHaveLength(78);
    });

    it("falha permanente encerra a execução com auditoria", async () => {
      const w = build({ total: 40 });
      w.discovery.failures.push({ pagina: 1, times: 9, code: "BAD_REQUEST", retryable: false });
      const runId = w.store.createRun(TENANT, QUERY);
      await w.orch.runOnce();
      expect([w.store.runs.get(runId)!.status, w.store.runs.get(runId)!.pauseReason]).toEqual(["FAILED", "DJEN_BAD_REQUEST"]);
      expect(w.store.audit.map((a) => a.action)).toEqual(["collection.run.failed"]);
    });

    it("falhas transitórias além do limite encerram a execução", async () => {
      const w = build({ total: 40, config: { discoveryMaxFailures: 2 } });
      w.discovery.failures.push({ pagina: 1, times: 99, code: "TIMEOUT", retryable: true });
      const runId = w.store.createRun(TENANT, QUERY);
      for (let i = 0; i < 6; i += 1) {
        await w.orch.runOnce();
        w.clock.advance(130_000);
      }
      expect(w.store.runs.get(runId)!.status).toBe("FAILED");
      expect(w.discovery.fetched).toEqual([1, 1, 1]);
    });

    it("janela de requisições esgotada pausa por um minuto e retoma na próxima página", async () => {
      const w = build({ total: 60 });
      w.discovery.exhaustWindowAfter = 1;
      const runId = w.store.createRun(TENANT, QUERY);
      await w.orch.runOnce();
      expect(w.discovery.fetched).toEqual([1]);
      expect(w.store.runs.get(runId)!.status).toBe("PAUSED");
      w.clock.advance(30_000);
      expect(await w.orch.runOnce()).toBe("idle");
      w.clock.advance(31_000);
      await w.orch.runOnce();
      expect(w.discovery.fetched).toEqual([1, 2, 3]);
    });

    it("pedido de parada devolve a execução com o checkpoint preservado", async () => {
      let stop = false;
      const w = build({ total: 60, isStopping: () => stop });
      const runId = w.store.createRun(TENANT, QUERY);
      const originalFetch = w.discovery.fetchPage.bind(w.discovery);
      w.discovery.fetchPage = async (q, p) => {
        const r = await originalFetch(q, p);
        stop = true;
        return r;
      };
      await w.orch.runOnce();
      const run = w.store.runs.get(runId)!;
      expect([run.status, run.discoveryDone, run.discoveryState.proximaPagina]).toEqual(["QUEUED", false, 2]);
      stop = false;
      w.discovery.fetchPage = originalFetch;
      await w.orch.runOnce();
      expect(w.discovery.fetched).toEqual([1, 2, 3]);
    });
  });

  it("nova coleta com a fonte falhando nunca degrada os resultados conclusivos anteriores", async () => {
    const clock = makeClock();
    const store = new InMemoryCollectionWorkStore(clock);
    const ok = build({ total: 5, clock, store, answer: (n) => datajudResult({ processos: [datajudHit({ numeroProcesso: n, movimentos: movimentos(4) })] }) });
    const run1 = store.createRun(TENANT, QUERY);
    expect(await drain(ok, run1)).toBe("COMPLETED");
    const snapshot = JSON.stringify([...store.tracked.entries()]);

    const failing = (code: UpstreamFailureCode) => build({ total: 5, clock, store, workerId: "w2", answer: () => datajudResult({ failure: code }) });
    for (const code of ["TIMEOUT", "RATE_LIMITED", "BAD_GATEWAY"] as const) {
      const w = failing(code);
      const run = store.createRun(TENANT, QUERY);
      await drain(w, run, 600_000, 400);
      expect(JSON.stringify([...store.tracked.entries()].map(([k, v]) => [k, { ...v, lastItemStatus: null }]))).toBe(
        JSON.stringify(JSON.parse(snapshot).map(([k, v]: [string, object]) => [k, { ...v, lastItemStatus: null }])),
      );
    }
    const partial = build({ total: 5, clock, store, workerId: "w3", answer: (n) => datajudResult({ processos: [datajudHit({ numeroProcesso: n, movimentos: movimentos(50) })], parcial: PARTIAL_SHARDS }) });
    const run3 = store.createRun(TENANT, QUERY);
    await drain(partial, run3, 600_000, 400);
    expect([...store.tracked.values()].every((t) => t.quality === "CONCLUSIVE" && t.movementCount === 4)).toBe(true);
  });

  it("não executa em paralelo consigo mesmo", async () => {
    const w = build({ total: 3 });
    w.store.createRun(TENANT, QUERY);
    const first = w.orch.runOnce();
    await expect(w.orch.runOnce()).rejects.toThrow("orchestrator_reentrancy");
    await first;
  });

  it("parada pedida antes de começar não reivindica nada", async () => {
    const w = build({ total: 3, isStopping: () => true });
    const runId = w.store.createRun(TENANT, QUERY);
    expect(await w.orch.runOnce()).toBe("idle");
    expect(w.store.runs.get(runId)!.status).toBe("QUEUED");
    expect(w.datajud.calls).toHaveLength(0);
  });

  it("logs nunca contêm OAB, número de processo nem texto de resposta", async () => {
    const lines: string[] = [];
    const w = build({
      total: 12,
      log: (level, event, meta) => lines.push(JSON.stringify({ level, event, meta })),
      answer: (n) => (Number(n) % 3 === 0 ? datajudResult({ failure: "TIMEOUT" }) : datajudResult({ numero: n })),
    });
    const runId = w.store.createRun(TENANT, QUERY);
    await drain(w, runId, 120_000, 100);
    expect(lines.length).toBeGreaterThan(10);
    const all = lines.join("\n");
    expect(all).not.toContain(OAB);
    expect(all).not.toMatch(/\d{20}/);
    expect(all).not.toContain("DF");
  });
});
