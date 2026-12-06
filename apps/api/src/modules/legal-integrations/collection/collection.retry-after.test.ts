import { describe, expect, it } from "vitest";
import { CollectionOrchestrator, type LogFn } from "./collection.orchestrator";
import { datajudHit, datajudResult } from "./collection.fixtures";
import type { CollectionQuery } from "./collection.ports";
import { InMemoryCollectionWorkStore } from "./in-memory-collection.store";
import { RequestPacer } from "./request-pacer";
import type { DatajudResult } from "../datajud.client";

const N = (i: number) => `${String(i).padStart(7, "0")}002026807${"0001"}`;
const QUERY: CollectionQuery = { numeroOab: "12345", ufOab: "DF", itensPorPagina: 100 };

function setup(answer: (numero: string, call: number) => DatajudResult, total = 3) {
  let t = 1_000_000_000_000;
  const clock = { now: () => t, sleep: async (ms: number) => void (t += ms) };
  const store = new InMemoryCollectionWorkStore(clock);
  const calls: { numero: string; at: number }[] = [];
  const logs: { event: string; meta: Record<string, unknown> }[] = [];
  const log: LogFn = (_l, event, meta) => void logs.push({ event, meta });
  const numbers = Array.from({ length: total }, (_, i) => N(i + 1));
  const orch = new CollectionOrchestrator({
    store, workerId: "w", clock, random: () => 0.5, log,
    datajud: {
      async searchByNumber(numero) {
        calls.push({ numero, at: clock.now() });
        clock.sleep(1_000);
        return answer(numero, calls.filter((c) => c.numero === numero).length);
      },
    },
    discovery: { fetchPage: async () => ({ processes: numbers.map((numero) => ({ numero, ultimaPublicacao: "2026-11-01" })), descartados: 0, totalNaFonte: total, totalTruncado: false, proximaPagina: null, janelaEsgotada: false, failure: null }) },
    config: { datajudMinIntervalMs: 3_000, discoveryMinIntervalMs: 0 },
  });
  return { clock, store, orch, calls, logs };
}

const rateLimited = (retryAfterMs: number | null): DatajudResult => {
  const r = datajudResult({ failure: "RATE_LIMITED" });
  r.upstream.httpStatus = 429;
  r.upstream.retryAfterMs = retryAfterMs;
  return r;
};

describe("Retry-After no agendamento da coleta", () => {
  it("honra um Retry-After maior que o cooldown padrão: pausa da execução e retentativa do item só depois do pedido", async () => {
    const w = setup(() => rateLimited(900_000));
    const runId = w.store.createRun("t", QUERY);
    await w.orch.runUntilIdle();
    expect(w.calls).toHaveLength(1);
    const run = w.store.runs.get(runId)!;
    expect(run.status).toBe("PAUSED");
    expect(run.nextAttemptAt! - w.clock.now()).toBeGreaterThanOrEqual(900_000 - 2_000); // cooldown padrão é 300 s
    const item = [...w.store.items.values()].find((i) => i.status === "INCOMPLETE")!;
    expect(item.nextAttemptAt! - w.clock.now()).toBeGreaterThanOrEqual(900_000 - 2_000); // backoff padrão do item é 120 s
    // 10 min depois: nada é consultado
    w.clock.sleep(600_000);
    await w.orch.runUntilIdle();
    expect(w.calls).toHaveLength(1);
    // depois do pedido, volta
    w.clock.sleep(320_000);
    await w.orch.runUntilIdle();
    expect(w.calls.length).toBeGreaterThan(1);
  });

  it("sem Retry-After mantém o comportamento anterior (cooldown e backoff próprios)", async () => {
    const w = setup(() => rateLimited(null));
    const runId = w.store.createRun("t", QUERY);
    await w.orch.runUntilIdle();
    const wait = w.store.runs.get(runId)!.nextAttemptAt! - w.clock.now();
    expect(wait).toBeLessThanOrEqual(300_000);
    expect(wait).toBeGreaterThan(200_000);
  });

  it("o intervalo entre consultas respeita o pedido da fonte também para OUTROS itens (pacer)", async () => {
    let t = 0;
    const clock = { now: () => t, sleep: async (ms: number) => void (t += ms) };
    const pacer = new RequestPacer(3_000, clock);
    pacer.markDone();
    pacer.holdFor(120_000);
    await pacer.wait();
    expect(t).toBe(120_000);
    pacer.markDone();
    await pacer.wait();
    expect(t).toBe(123_000);
  });
});

describe("métricas por consulta no log (sem dado pessoal)", () => {
  it("registra requisições HTTP, reconsultas, orçamento e memória, separados das tentativas do item", async () => {
    const w = setup(() => {
      const r = datajudResult({ processos: [datajudHit({ numeroProcesso: N(1) })] });
      r.upstream.attempts = 4; // 4 requisições HTTP
      r.reconsultas = 2;
      r.orcamento = { esgotado: false, limiteMs: 180_000, usadoMs: 90_000 };
      return r;
    }, 1);
    w.store.createRun("t", QUERY);
    await w.orch.runUntilIdle();
    const rec = w.logs.find((l) => l.event === "collection.item.recorded")!;
    expect(rec.meta).toMatchObject({ status: "CONCLUSIVE_DATA", attempts: 1, httpRequests: 4, reconsultas: 2, budgetExhausted: false, retryAfterMs: null });
    expect(typeof rec.meta.rssMb).toBe("number");
    expect(typeof rec.meta.heapMb).toBe("number");
    const text = JSON.stringify(w.logs);
    expect(text).not.toContain(N(1));
    expect(text).not.toContain("12345");
  });

  it("orçamento esgotado fica visível na métrica", async () => {
    const w = setup(() => {
      const r = datajudResult({ failure: "TIMEOUT" });
      r.orcamento = { esgotado: true, limiteMs: 180_000, usadoMs: 180_000 };
      return r;
    }, 1);
    w.store.createRun("t", QUERY);
    await w.orch.runUntilIdle();
    expect(w.logs.find((l) => l.event === "collection.item.recorded")!.meta).toMatchObject({ status: "INCOMPLETE", budgetExhausted: true });
  });
});
