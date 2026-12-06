import { describe, expect, it, vi } from "vitest";
import { DjenClient } from "../djen.client";
import type { LabConfig } from "../lab.config";
import { DjenDiscoverySource, publicationDate } from "./discovery.djen";

const N = (i: number) => String(i).padStart(20, "0").replace(/^0{3}/, "000").slice(0, 13) + "807" + String(i).padStart(4, "0");
const config: LabConfig = {
  enabled: true, datajudUrl: "http://x", datajudTimeoutMs: 1000, jurisprudenciaUrl: "http://x", jurisprudenciaTimeoutMs: 1000,
  djenUrl: "https://djen.test/api/v1/comunicacao", djenTimeoutMs: 1000, maxRetries: 0,
};
const query = { numeroOab: "12345", ufOab: "DF", itensPorPagina: 100 as const };

const item = (i: number, over: Record<string, unknown> = {}) => ({
  id: i,
  numero_processo: N(i),
  siglaTribunal: "TJDFT",
  data_disponibilizacao: "2026-10-26",
  texto: "TEOR SIGILOSO DE TESTE",
  destinatarios: [{ nome: "PARTE FICTICIA", polo: "A" }],
  destinatarioadvogados: [{ advogado: { nome: "ADVOGADO FICTICIO", numero_oab: "99999", uf_oab: "SP" } }],
  ...over,
});
const ok = (body: unknown, remaining = "19", status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "x-ratelimit-limit": "20", "x-ratelimit-remaining": remaining } });
const source = (fetchImpl: unknown) => new DjenDiscoverySource(new DjenClient(config, fetchImpl as typeof fetch));

describe("DjenDiscoverySource", () => {
  it("devolve só número e data de publicação; partes, advogados, teor e JSON bruto são descartados", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok({ count: 3, items: [item(1), item(2), item(3, { data_disponibilizacao: "2026-10-23" })] }));
    const page = await source(fetchImpl).fetchPage(query, 1);
    expect(page.processes).toEqual([
      { numero: N(1), ultimaPublicacao: "2026-10-26" },
      { numero: N(2), ultimaPublicacao: "2026-10-26" },
      { numero: N(3), ultimaPublicacao: "2026-10-23" },
    ]);
    const serialized = JSON.stringify(page);
    for (const leak of ["PARTE FICTICIA", "ADVOGADO FICTICIO", "99999", "TEOR SIGILOSO", "destinatarios"]) expect(serialized).not.toContain(leak);
    expect(page.proximaPagina).toBeNull();
    expect(page.failure).toBeNull();
  });

  it("pede ao DJEN 100 itens por página, a página certa e a janela de datas", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok({ count: 0, items: [] }));
    await source(fetchImpl).fetchPage({ ...query, dataInicio: "2026-11-01" }, 3);
    const p = new URL(fetchImpl.mock.calls[0]![0] as string).searchParams;
    expect(Object.fromEntries(p)).toEqual({
      siglaTribunal: "TJDFT", pagina: "3", itensPorPagina: "100", numeroOab: "12345", ufOab: "DF", dataDisponibilizacaoInicio: "2026-11-01",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("indica a próxima página enquanto houver resultados, e encerra na última", async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => ok({ count: 250, items: [item(1)] }));
    const s = source(fetchImpl);
    expect((await s.fetchPage(query, 1)).proximaPagina).toBe(2);
    expect((await s.fetchPage(query, 2)).proximaPagina).toBe(3);
    expect((await s.fetchPage(query, 3)).proximaPagina).toBeNull();
  });

  it("janela de requisições quase esgotada pede espera antes da próxima página", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok({ count: 500, items: [item(1)] }, "1"));
    const page = await source(fetchImpl).fetchPage(query, 1);
    expect([page.janelaEsgotada, page.proximaPagina]).toEqual([true, 2]);
  });

  it("número fora do padrão do TJDFT vira inválido e sem número é descartado e contado", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      ok({ count: 3, items: [item(1), item(2, { numero_processo: "07318346020238260015" }), item(3, { numero_processo: null }), item(4, { siglaTribunal: "TJSP" })] }),
    );
    const page = await source(fetchImpl).fetchPage(query, 1);
    expect(page.processes).toEqual([
      { numero: N(1), ultimaPublicacao: "2026-10-26" },
      { numero: "07318346020238260015", ultimaPublicacao: "2026-10-26", invalido: true },
    ]);
    expect(page.descartados).toBe(2);
  });

  it("total no teto da fonte (10.000) é sinalizado como truncado", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok({ count: 10_000, items: [item(1)] }));
    expect((await source(fetchImpl).fetchPage(query, 1)).totalTruncado).toBe(true);
  });

  it.each([
    [429, "RATE_LIMITED", true],
    [503, "UNAVAILABLE", true],
    [400, "BAD_REQUEST", false],
    [403, "FORBIDDEN", false],
  ])("HTTP %i vira falha %s (retentável: %s) sem insistir", async (status, code, retryable) => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("{}", { status }));
    const page = await source(fetchImpl).fetchPage(query, 2);
    expect(page.failure).toEqual({ code, retryable });
    expect(page.processes).toEqual([]);
    expect(page.proximaPagina).toBe(2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("OAB malformada é falha permanente sem chamar a fonte", async () => {
    const fetchImpl = vi.fn();
    const page = await source(fetchImpl).fetchPage({ ...query, numeroOab: "ABC" }, 1);
    expect(page.failure).toEqual({ code: "BAD_REQUEST", retryable: false });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("78 processos distintos em 1 página de 100 (cenário medido: 4 requisições com 367 comunicações)", async () => {
    const items = Array.from({ length: 100 }, (_, i) => item((i % 78) + 1, { id: 1000 + i }));
    const fetchImpl = vi.fn().mockResolvedValue(ok({ count: 100, items }));
    const page = await source(fetchImpl).fetchPage(query, 1);
    expect(page.processes).toHaveLength(100);
    expect(new Set(page.processes.map((p) => p.numero)).size).toBe(78);
  });
});

describe("publicationDate", () => {
  it.each([
    ["2026-10-26", "2026-10-26"],
    ["2026-10-26T03:00:00.000Z", "2026-10-26"],
    ["26/10/2026", "2026-10-26"],
    ["ontem", null],
    ["", null],
    [null, null],
  ])("%s → %s", (input, expected) => {
    expect(publicationDate(input)).toBe(expected);
  });
});
