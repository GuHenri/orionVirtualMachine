import { afterEach, describe, expect, it, vi } from "vitest";
import { loadAuthConfig } from "../src/modules/platform/auth/auth.config";
import { createOabLookup, DjenReferenceRegistry, OffOabRegistry } from "../src/modules/platform/auth/oab-registry";
import { loadLabConfig } from "../src/modules/legal-integrations/lab.config";
import type { DjenCollection } from "../src/modules/legal-integrations/djen.client";

// Dados 100% sintéticos: OAB e nome fictícios.
const OAB = "12345";
const UF = "DF";
const NOME = "Advogado Sintetico de Teste";

const collection = (over: Partial<DjenCollection> = {}): DjenCollection => ({
  source: "djen", total: 0, totalTruncado: false, coletadas: 0, paginasConsultadas: 1, itensPorPagina: 100, completa: true,
  motivoParada: "completo", proximaPagina: null, falha: null, comunicacoes: [], paginas: [], ...over,
});

function captureLogs(): string[] {
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" ")));
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" ")));
  return lines;
}

afterEach(() => vi.restoreAllMocks());

describe("consulta OAB do cadastro: indisponibilidade observável e sanitizada", () => {
  it.each(["TIMEOUT", "NETWORK", "FORBIDDEN"])("falha %s da fonte: UNAVAILABLE e um aviso com o código, sem OAB, UF ou nome", async (code) => {
    const logs = captureLogs();
    const reg = new DjenReferenceRegistry({ collect: async () => collection({ falha: { code, message: `detalhe ${OAB}/${UF}` } as never, completa: false, motivoParada: "falha" }) });
    await expect(reg.lookup(UF, OAB)).resolves.toEqual({ status: "UNAVAILABLE" });
    const lines = logs.filter((l) => l.includes("auth.oab_lookup.unavailable"));
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]!);
    expect(entry).toMatchObject({ level: "warn", source: "djen", code });
    expect(lines[0]).not.toContain(OAB);
    expect(lines[0]).not.toContain("detalhe");
  });

  it("exceção inesperada: UNAVAILABLE e aviso genérico, sem a mensagem do erro", async () => {
    const logs = captureLogs();
    const reg = new DjenReferenceRegistry({ collect: async () => { throw new Error(`falhou para ${OAB} ${NOME}`); } });
    await expect(reg.lookup(UF, OAB)).resolves.toEqual({ status: "UNAVAILABLE" });
    const line = logs.find((l) => l.includes("auth.oab_lookup.unavailable"))!;
    expect(JSON.parse(line)).toMatchObject({ level: "warn", source: "djen", code: "EXCEPTION" });
    expect(line).not.toContain(OAB);
    expect(line).not.toContain(NOME);
  });

  it("sucesso não gera aviso de indisponibilidade", async () => {
    const logs = captureLogs();
    const reg = new DjenReferenceRegistry({
      collect: async () => collection({ comunicacoes: [{ advogados: [{ nome: NOME, oab: OAB, uf: UF }] } as never] }),
    });
    await expect(reg.lookup(UF, OAB)).resolves.toEqual({ status: "FOUND", name: NOME, source: "DJEN_REFERENCE" });
    expect(logs.some((l) => l.includes("auth.oab_lookup.unavailable"))).toBe(false);
  });
});

describe("timeout próprio da consulta OAB do cadastro", () => {
  it("padrão de 8 s, ajustável por AUTH_OAB_LOOKUP_TIMEOUT_MS e limitado a 1–30 s", () => {
    expect(loadAuthConfig({}).oabLookupTimeoutMs).toBe(8000);
    expect(loadAuthConfig({ AUTH_OAB_LOOKUP_TIMEOUT_MS: "5000" }).oabLookupTimeoutMs).toBe(5000);
    expect(loadAuthConfig({ AUTH_OAB_LOOKUP_TIMEOUT_MS: "10" }).oabLookupTimeoutMs).toBe(1000);
    expect(loadAuthConfig({ AUTH_OAB_LOOKUP_TIMEOUT_MS: "999999" }).oabLookupTimeoutMs).toBe(30000);
  });

  it("modo off: nenhuma consulta externa", () => {
    expect(createOabLookup(loadAuthConfig({}), loadLabConfig({}))).toBeInstanceOf(OffOabRegistry);
  });

  it("modo djen: usa o timeout do cadastro, não o do laboratório (fonte fora do ar responde UNAVAILABLE rápido)", async () => {
    captureLogs();
    const auth = loadAuthConfig({ AUTH_OAB_LOOKUP: "djen", AUTH_OAB_LOOKUP_TIMEOUT_MS: "1000" });
    const lab = loadLabConfig({ DJEN_TIMEOUT_MS: "60000" });
    // Simula o relay/PC desligado: a requisição nunca responde, só termina quando abortada.
    const hang = (_url: string, init?: { signal?: AbortSignal }) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    const lookup = createOabLookup(auth, lab, hang as never);
    const started = Date.now();
    await expect(lookup.lookup(UF, OAB)).resolves.toEqual({ status: "UNAVAILABLE" });
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});
