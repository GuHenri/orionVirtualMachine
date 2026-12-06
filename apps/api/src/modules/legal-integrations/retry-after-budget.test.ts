import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatajudClient } from "./datajud.client";
import type { LabConfig } from "./lab.config";
import { parseRetryAfter, requestJson } from "./upstream-http";

/** Sem rede: fetch simulado + relógio falso. */
const HITS = { took: 1, timed_out: false, _shards: { total: 3, successful: 3, skipped: 0, failed: 0 }, hits: { total: { value: 0 }, hits: [] } };
const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });
const NUM = "00000000020268070001";

const cfg = (over: Partial<LabConfig> = {}): LabConfig => ({
  enabled: true, datajudApiKey: "k", datajudUrl: "https://x.invalid/_search", datajudTimeoutMs: 60_000,
  jurisprudenciaUrl: "https://x.invalid", jurisprudenciaTimeoutMs: 1000, djenUrl: "https://x.invalid", djenTimeoutMs: 1000,
  maxRetries: 1, datajudIncompleteRetries: 2, datajudRetryDelayMs: 4_000, ...over,
});

/** Fetch que nunca responde: só termina quando o AbortSignal dispara (o que o timeout faz). */
const hanging = (log: { at: number }[]): typeof fetch =>
  ((_u: unknown, init?: RequestInit) => {
    log.push({ at: Date.now() });
    return new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
  }) as typeof fetch;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.5);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("parseRetryAfter", () => {
  it("aceita segundos inteiros e data HTTP; ignora o ilegível", () => {
    expect(parseRetryAfter("120")).toBe(120_000);
    expect(parseRetryAfter("0")).toBe(0);
    const now = Date.parse("2026-11-17T00:00:00Z");
    expect(parseRetryAfter("Tue, 17 Nov 2026 00:01:30 GMT", now)).toBe(90_000);
    expect(parseRetryAfter("Mon, 16 Nov 2026 00:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter("amanha")).toBeNull();
    expect(parseRetryAfter("-5")).toBeNull();
    expect(parseRetryAfter(null)).toBeNull();
  });
});

describe("requestJson: Retry-After, prazo-limite e texto bruto", () => {
  const base = { url: "https://x.invalid", headers: {}, payload: {}, timeoutMs: 60_000, maxRetries: 1, retryDelayMs: 1_000 };

  it("429 com Retry-After curto: espera o que a fonte pediu (não o atraso fixo) e repete uma vez", async () => {
    const starts: number[] = [];
    const f = (async () => {
      starts.push(Date.now());
      return starts.length === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "7" } }) : json(HITS);
    }) as typeof fetch;
    const p = requestJson({ ...base, fetchImpl: f });
    await vi.advanceTimersByTimeAsync(7_000);
    const r = await p;
    expect(starts).toHaveLength(2);
    expect(starts[1]! - starts[0]!).toBe(7_000);
    expect(r.failure).toBeUndefined();
    expect(r.attempts).toBe(2);
  });

  it("Retry-After acima do limite conservador (30 s): NÃO repete dentro da consulta e devolve o pedido da fonte", async () => {
    let calls = 0;
    const f = (async () => {
      calls += 1;
      return new Response("{}", { status: 429, headers: { "retry-after": "600" } });
    }) as typeof fetch;
    const r = await requestJson({ ...base, fetchImpl: f });
    expect(calls).toBe(1);
    expect(r.failure?.code).toBe("RATE_LIMITED");
    expect(r.retryAfterMs).toBe(600_000);
  });

  it("sem Retry-After mantém o comportamento anterior (atraso fixo)", async () => {
    let calls = 0;
    const f = (async () => (++calls === 1 ? new Response("{}", { status: 503 }) : json(HITS))) as typeof fetch;
    const p = requestJson({ ...base, fetchImpl: f });
    await vi.advanceTimersByTimeAsync(1_000);
    const r = await p;
    expect(calls).toBe(2);
    expect(r.retryAfterMs).toBeUndefined();
  });

  it("prazo-limite encurta o tempo limite da requisição e impede nova tentativa", async () => {
    const log: { at: number }[] = [];
    const t0 = Date.now();
    const p = requestJson({ ...base, timeoutMs: 60_000, fetchImpl: hanging(log), deadlineAt: t0 + 12_000 });
    await vi.advanceTimersByTimeAsync(12_000);
    const r = await p;
    expect(r.failure?.code).toBe("TIMEOUT");
    expect(r.deadlineHit).toBe(true);
    expect(Date.now() - t0).toBe(12_000);
    expect(log).toHaveLength(1);
  });

  it("Retry-After que não cabe no prazo-limite não é esperado", async () => {
    let calls = 0;
    const f = (async () => {
      calls += 1;
      return new Response("{}", { status: 429, headers: { "retry-after": "20" } });
    }) as typeof fetch;
    const t0 = Date.now();
    const r = await requestJson({ ...base, fetchImpl: f, deadlineAt: t0 + 10_000 });
    expect(calls).toBe(1);
    expect(r.deadlineHit).toBe(true);
    expect(r.retryAfterMs).toBe(20_000);
  });

  it("discardRawOnSuccess: sucesso não guarda o texto bruto; erro continua guardando", async () => {
    const ok = await requestJson({ ...base, fetchImpl: (async () => json(HITS)) as typeof fetch, discardRawOnSuccess: true });
    expect(ok.rawText).toBe("");
    expect(ok.body).toEqual(HITS);
    const keep = await requestJson({ ...base, fetchImpl: (async () => json(HITS)) as typeof fetch });
    expect(keep.rawText.length).toBeGreaterThan(10);
    const err = await requestJson({ ...base, maxRetries: 0, fetchImpl: (async () => new Response("falhou", { status: 500 })) as typeof fetch, discardRawOnSuccess: true });
    expect(err.rawText).toBe("falhou");
  });
});

describe("DatajudClient: orçamento total de tempo por processo", () => {
  it("o pior caso anterior (3 consultas x 60 s + esperas) agora termina dentro do orçamento", async () => {
    const log: { at: number }[] = [];
    const client = new DatajudClient(cfg({ datajudTotalBudgetMs: 90_000 }), hanging(log));
    const t0 = Date.now();
    let resolvedAt = 0;
    const p = client.searchByNumber(NUM).then((x) => ((resolvedAt = Date.now()), x));
    await vi.advanceTimersByTimeAsync(120_000);
    const r = await p;
    const elapsed = resolvedAt - t0;
    expect(elapsed).toBeLessThanOrEqual(90_000);
    expect(r.upstream.failure?.code).toBe("TIMEOUT");
    expect(r.orcamento).toMatchObject({ esgotado: true, limiteMs: 90_000 });
    expect(r.orcamento!.usadoMs).toBeLessThanOrEqual(90_000);
    expect(r.reconsultas).toBeLessThanOrEqual(1);
  });

  it("sem orçamento configurado o comportamento anterior permanece (até 3 consultas)", async () => {
    const log: { at: number }[] = [];
    const client = new DatajudClient(cfg({ datajudTotalBudgetMs: undefined, datajudTimeoutMs: 10_000 }), hanging(log));
    const p = client.searchByNumber(NUM);
    await vi.advanceTimersByTimeAsync(200_000);
    const r = await p;
    expect(log).toHaveLength(3);
    expect(r.reconsultas).toBe(2);
    expect(r.orcamento).toBeUndefined();
  });

  it("orçamento folgado não interfere em consulta que responde", async () => {
    const client = new DatajudClient(cfg({ datajudTotalBudgetMs: 180_000 }), (async () => json(HITS)) as typeof fetch);
    const r = await client.searchByNumber(NUM);
    expect(r.orcamento).toMatchObject({ esgotado: false });
    expect(r.upstream.rawText).toBe("");
    expect(r.reconsultas).toBe(0);
    expect(r.upstream.attempts).toBe(1);
  });

  it("429 com Retry-After longo encerra a consulta sem reconsultar e devolve o pedido para o agendador", async () => {
    let calls = 0;
    const f = (async () => {
      calls += 1;
      return new Response("{}", { status: 429, headers: { "retry-after": "900" } });
    }) as typeof fetch;
    const r = await new DatajudClient(cfg({ datajudTotalBudgetMs: 180_000 }), f).searchByNumber(NUM);
    expect(calls).toBe(1);
    expect(r.reconsultas).toBe(0);
    expect(r.upstream.failure?.code).toBe("RATE_LIMITED");
    expect(r.upstream.retryAfterMs).toBe(900_000);
  });

  it("429 com Retry-After curto: reconsulta só depois do pedido", async () => {
    const starts: number[] = [];
    const f = (async () => {
      starts.push(Date.now());
      return starts.length === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "20" } }) : json(HITS);
    }) as typeof fetch;
    const p = new DatajudClient(cfg({ datajudTotalBudgetMs: 180_000, maxRetries: 0 }), f).searchByNumber(NUM);
    await vi.advanceTimersByTimeAsync(25_000);
    const r = await p;
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(20_000);
    expect(r.reconsultas).toBe(1);
    expect(r.upstream.failure).toBeUndefined();
  });
});
