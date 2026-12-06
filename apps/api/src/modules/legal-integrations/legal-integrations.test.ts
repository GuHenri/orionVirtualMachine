import { describe, expect, it, vi } from "vitest";
import { DatajudClient, detectPartial, LabInputError, LabNotConfiguredError, normalizeCnjNumber, normalizeDatajudHit } from "./datajud.client";
import { DjenClient, DJEN_PAGE_SIZE } from "./djen.client";
import { buildJurisprudenciaPayload, JurisprudenciaClient, jurisprudenciaRequestSchema } from "./jurisprudencia.client";
import type { LabConfig } from "./lab.config";
import { failureForStatus, postJson } from "./upstream-http";

// Respostas abaixo são fixtures sintéticas para testar o código; não representam dados reais.
const config: LabConfig = {
  enabled: true,
  datajudApiKey: "test-key",
  datajudUrl: "https://datajud.test/_search",
  datajudTimeoutMs: 200,
  jurisprudenciaUrl: "https://juris.test/pesquisa",
  jurisprudenciaTimeoutMs: 200,
  djenUrl: "https://djen.test/comunicacao",
  djenTimeoutMs: 200,
  maxRetries: 1,
};

function jsonResponse(status: number, body: unknown) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
}

describe("normalizeCnjNumber", () => {
  it("aceita formato CNJ e só dígitos do TJDFT", () => {
    expect(normalizeCnjNumber("0731834-60.2023.8.07.0015")).toBe("07318346020238070015");
    expect(normalizeCnjNumber("07318346020238070015")).toBe("07318346020238070015");
  });
  it("rejeita número malformado e de outro tribunal", () => {
    expect(() => normalizeCnjNumber("123")).toThrow(LabInputError);
    expect(() => normalizeCnjNumber("0731834-60.2023.8.26.0015")).toThrow(/TJDFT/);
  });
});

describe("normalizeDatajudHit", () => {
  it("converte campos presentes e lista os ausentes sem inventar valores", () => {
    const p = normalizeDatajudHit({
      _source: {
        numeroProcesso: "07318346020238070015",
        tribunal: "TJDFT",
        dataAjuizamento: "20230102030405",
        classe: { codigo: 1, nome: "Classe X" },
        movimentos: [
          { codigo: 1, nome: "A", dataHora: "2023-01-01T00:00:00.000Z" },
          { codigo: 2, nome: "B", dataHora: "2023-02-01T00:00:00.000Z" },
        ],
      },
    });
    expect(p.dataAjuizamento).toBe("2023-01-02T03:04:05");
    expect(p.movimentos.map((m) => m.codigo)).toEqual([2, 1]);
    expect(p.camposAusentes).toEqual(["grau", "assuntos", "orgaoJulgador"]);
    expect(p.orgaoJulgador).toBeNull();
  });

  const richHit = {
    _source: {
      numeroProcesso: "00000000020268070001",
      tribunal: "TJDFT",
      grau: "G1",
      dataAjuizamento: "20260101000000",
      classe: { codigo: 157, nome: "Cumprimento Provisório de Sentença" },
      assuntos: [{ codigo: 10671, nome: "Obrigação de Fazer / Não Fazer" }, { nome: "Sem código" }],
      orgaoJulgador: { codigo: 7101, nome: "3ª VARA CÍVEL", codigoMunicipioIBGE: 5300108 },
      "@timestamp": "2026-10-10T20:35:42.160000Z",
      dataHoraUltimaAtualizacao: "2026-10-09T10:00:00.000Z",
      movimentos: [
        {
          codigo: 26,
          nome: "Distribuição",
          dataHora: "2026-07-24T10:16:45.000Z",
          complementosTabelados: [{ codigo: 2, descricao: "tipo_de_distribuicao_redistribuicao", valor: 4, nome: "dependência" }],
          orgaoJulgador: { codigo: "7101", nome: "3ª VARA CÍVEL" },
        },
        { codigo: 970, nome: "Sem complemento", dataHora: "2026-07-25T10:00:00.000Z" },
      ],
    },
  };

  it("preserva complementos tabelados, órgão do movimento, códigos TPU e @timestamp", () => {
    const p = normalizeDatajudHit(richHit);
    expect(p.classeCodigo).toBe(157);
    expect(p.assuntosDetalhe).toEqual([
      { codigo: 10671, nome: "Obrigação de Fazer / Não Fazer" },
      { codigo: null, nome: "Sem código" },
    ]);
    expect(p.orgaoJulgadorCodigo).toBe(7101);
    expect(p.orgaoJulgadorCodigoMunicipioIBGE).toBe(5300108);
    expect(p.timestamp).toBe("2026-10-10T20:35:42.160000Z");
    const distribuicao = p.movimentos.find((m) => m.codigo === 26)!;
    expect(distribuicao.complementos).toEqual([
      { codigo: 2, descricao: "tipo_de_distribuicao_redistribuicao", valor: 4, nome: "dependência" },
    ]);
    // código do órgão do movimento chega como texto na fonte e é normalizado para número
    expect(distribuicao.orgaoJulgador).toEqual({ codigo: 7101, nome: "3ª VARA CÍVEL" });
  });

  it("mantém inalterados os campos já existentes (contrato aditivo)", () => {
    const p = normalizeDatajudHit(richHit);
    expect(p.classe).toBe("Cumprimento Provisório de Sentença");
    expect(p.assuntos).toEqual(["Obrigação de Fazer / Não Fazer", "Sem código"]);
    expect(p.orgaoJulgador).toBe("3ª VARA CÍVEL");
    expect(p.dataHoraUltimaAtualizacao).toBe("2026-10-09T10:00:00.000Z");
    expect(p.movimentos.map((m) => [m.data, m.codigo, m.descricao])).toEqual([
      ["2026-07-25T10:00:00.000Z", 970, "Sem complemento"],
      ["2026-07-24T10:16:45.000Z", 26, "Distribuição"],
    ]);
    expect(p.camposAusentes).toEqual([]);
  });

  it("usa vazio/nulo, sem inventar valores, quando a fonte não traz os campos novos", () => {
    const p = normalizeDatajudHit({
      _source: {
        classe: { nome: "Sem código" },
        movimentos: [{ codigo: 1, nome: "A", dataHora: "2023-01-01T00:00:00.000Z", complementosTabelados: "inválido", orgaoJulgador: {} }],
      },
    });
    expect(p.classeCodigo).toBeNull();
    expect(p.assuntosDetalhe).toEqual([]);
    expect(p.orgaoJulgadorCodigo).toBeNull();
    expect(p.orgaoJulgadorCodigoMunicipioIBGE).toBeNull();
    expect(p.timestamp).toBeNull();
    expect(p.movimentos[0]!.complementos).toEqual([]);
    expect(p.movimentos[0]!.orgaoJulgador).toBeNull();
  });

  it("ignora complementos malformados sem descartar os válidos", () => {
    const p = normalizeDatajudHit({
      _source: {
        movimentos: [
          { codigo: 1, dataHora: "2023-01-01T00:00:00.000Z", complementosTabelados: [null, "x", { codigo: "3", valor: "txt" }] },
        ],
      },
    });
    expect(p.movimentos[0]!.complementos).toEqual([{ codigo: 3, descricao: null, valor: "txt", nome: null }]);
  });
});

describe("postJson", () => {
  it("faz retry em 429 e devolve o status real final", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(jsonResponse(429, { error: "x" })).mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    const r = await postJson({ url: "https://x.test", headers: {}, payload: {}, timeoutMs: 100, maxRetries: 1, retryDelayMs: 1, fetchImpl });
    expect(r.httpStatus).toBe(200);
    expect(r.attempts).toBe(2);
    expect(r.failure).toBeUndefined();
  });

  it("não esconde falha persistente", async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => jsonResponse(503, { error: "down" }));
    const r = await postJson({ url: "https://x.test", headers: {}, payload: {}, timeoutMs: 100, maxRetries: 1, retryDelayMs: 1, fetchImpl });
    expect(r.httpStatus).toBe(503);
    expect(r.failure?.code).toBe("UNAVAILABLE");
    expect(r.attempts).toBe(2);
  });

  it("classifica timeout sem retry", async () => {
    const fetchImpl = vi.fn().mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
    );
    const r = await postJson({ url: "https://x.test", headers: {}, payload: {}, timeoutMs: 20, maxRetries: 2, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r.failure?.code).toBe("TIMEOUT");
    expect(r.httpStatus).toBeNull();
    expect(r.attempts).toBe(1);
  });

  it("mapeia os status exigidos", () => {
    for (const s of [400, 401, 403, 429, 500, 502, 503, 504]) {
      expect(failureForStatus(s)?.message).toContain(String(s));
    }
    expect(failureForStatus(200)).toBeUndefined();
  });
});

describe("DatajudClient", () => {
  it("envia APIKey e consulta por numeroProcesso normalizado", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { hits: { total: { value: 0 }, hits: [] } }));
    const r = await new DatajudClient(config, fetchImpl as unknown as typeof fetch).searchByNumber("0731834-60.2023.8.07.0015");
    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).authorization).toBe("APIKey test-key");
    expect(JSON.parse(init.body as string).query.match.numeroProcesso).toBe("07318346020238070015");
    expect(r.total).toBe(0);
    expect(r.processos).toEqual([]);
  });

  it("sinaliza resposta parcial (200 com partições falhando) em vez de afirmar 0 resultados", async () => {
    const body = { timed_out: false, _shards: { total: 3, successful: 1, failed: 2 }, hits: { total: { value: 0 }, hits: [] } };
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, body));
    const r = await new DatajudClient(config, fetchImpl as unknown as typeof fetch).searchByNumber("07318346020238070015");
    expect(r.parcial).toEqual({ shardsTotal: 3, shardsFalhos: 2, timedOut: false });
    expect(detectPartial({ _shards: { total: 3, failed: 0 } })).toBeNull();
  });

  describe("reconsulta de respostas incompletas", () => {
    const retryConfig: LabConfig = { ...config, maxRetries: 0, datajudIncompleteRetries: 2, datajudRetryDelayMs: 1 };
    const partial = { timed_out: false, _shards: { total: 3, successful: 2, failed: 1 }, hits: { total: { value: 0 }, hits: [] } };
    const complete = {
      _shards: { total: 3, successful: 3, failed: 0 },
      hits: { total: { value: 1 }, hits: [{ _source: { numeroProcesso: "07318346020238070015", grau: "G1" } }] },
    };
    const client = (fetchImpl: unknown, cfg = retryConfig) => new DatajudClient(cfg, fetchImpl as typeof fetch);

    it("reconsulta quando uma partição é rejeitada e devolve o resultado conclusivo", async () => {
      const fetchImpl = vi.fn().mockResolvedValueOnce(jsonResponse(200, partial)).mockResolvedValueOnce(jsonResponse(200, complete));
      const r = await client(fetchImpl).searchByNumber("07318346020238070015");
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(r.processos).toHaveLength(1);
      expect(r.parcial).toBeNull();
      expect(r.reconsultas).toBe(1);
      expect(r.upstream.attempts).toBe(2);
    });

    it("reconsulta após 429 e após timeout", async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(429, { message: "rate" }))
        .mockRejectedValueOnce(new Error("network down"))
        .mockResolvedValueOnce(jsonResponse(200, complete));
      const r = await client(fetchImpl).searchByNumber("07318346020238070015");
      expect(r.processos).toHaveLength(1);
      expect(r.reconsultas).toBe(2);
    });

    it("não troca dado por vazio: mantém a resposta parcial com processos", async () => {
      const partialWithData = { ...complete, _shards: { total: 3, successful: 2, failed: 1 } };
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(200, partialWithData))
        .mockResolvedValue(jsonResponse(200, partial));
      const r = await client(fetchImpl).searchByNumber("07318346020238070015");
      expect(r.processos).toHaveLength(1);
      expect(r.parcial).not.toBeNull();
      expect(r.reconsultas).toBe(2);
    });

    it("esgota o orçamento e continua sinalizando incompletude, sem afirmar ausência", async () => {
      const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, partial));
      const r = await client(fetchImpl).searchByNumber("07318346020238070015");
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      expect(r.parcial).toEqual({ shardsTotal: 3, shardsFalhos: 1, timedOut: false });
    });

    it("não repete falhas definitivas (401) nem respostas conclusivas sem resultado", async () => {
      const unauthorized = vi.fn().mockResolvedValue(jsonResponse(401, { message: "no" }));
      const r401 = await client(unauthorized).searchByNumber("07318346020238070015");
      expect(unauthorized).toHaveBeenCalledTimes(1);
      expect(r401.upstream.failure?.code).toBe("UNAUTHORIZED");

      const empty = vi.fn().mockResolvedValue(jsonResponse(200, { _shards: { total: 3, failed: 0 }, hits: { total: { value: 0 }, hits: [] } }));
      const r0 = await client(empty).searchByNumber("07318346020238070015");
      expect(empty).toHaveBeenCalledTimes(1);
      expect(r0.reconsultas).toBe(0);
    });
  });

  it("falha sem chave configurada", async () => {
    await expect(new DatajudClient({ ...config, datajudApiKey: undefined }).searchByNumber("07318346020238070015")).rejects.toBeInstanceOf(
      LabNotConfiguredError,
    );
  });
});

describe("JurisprudenciaClient", () => {
  it("monta termosAcessorios só com filtros oficiais preenchidos", () => {
    const req = jurisprudenciaRequestSchema.parse({ query: "Dano moral", relator: "FULANO", dataPublicacao: "2025-03-25", orgaoJulgador: "" });
    expect(buildJurisprudenciaPayload(req)).toEqual({
      query: "Dano moral",
      termosAcessorios: [
        { campo: "nomeRelator", valor: "FULANO" },
        { campo: "dataPublicacao", valor: "2025-03-25" },
      ],
      pagina: 0,
      tamanho: 10,
    });
  });

  it("limita tamanho a 40 e exige termo ou filtro", async () => {
    const client = new JurisprudenciaClient(config, vi.fn() as unknown as typeof fetch);
    await expect(client.search({ query: "x", tamanho: 41 })).rejects.toBeInstanceOf(LabInputError);
    await expect(client.search({ query: "" })).rejects.toThrow(/palavras-chave/);
  });

  it("normaliza registros e preserva o JSON original; não fabrica inteiro teor", async () => {
    const registro = { uuid: "u1", processo: "0000000-00.2025.8.07.0000", ementa: "E", nomeRelator: "R", possuiInteiroTeor: true };
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { hits: { value: 1 }, registros: [registro] }));
    const r = await new JurisprudenciaClient(config, fetchImpl as unknown as typeof fetch).search({ query: "x" });
    expect(r.total).toBe(1);
    expect(r.decisoes[0]).toMatchObject({ relator: "R", possuiInteiroTeor: true, inteiroTeor: null, orgaoJulgador: null });
    expect(r.decisoes[0]!.raw).toEqual(registro);
  });

  it("propaga erro real da fonte sem decisões", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(400, { message: ["tamanho"] }));
    const r = await new JurisprudenciaClient({ ...config, maxRetries: 0 }, fetchImpl as unknown as typeof fetch).search({ query: "x" });
    expect(r.upstream.httpStatus).toBe(400);
    expect(r.upstream.failure?.code).toBe("BAD_REQUEST");
    expect(r.decisoes).toEqual([]);
    expect(r.total).toBeNull();
  });
});

describe("DjenClient", () => {
  const item = {
    id: 1,
    numero_processo: "00000001520258070001",
    siglaTribunal: "TJDFT",
    tipoComunicacao: "Intimação",
    texto: "TEXTO DE TESTE",
    destinatarios: [{ nome: "PARTE TESTE", polo: "A" }],
    destinatarioadvogados: [
      { advogado: { nome: "ADVOGADO TESTE", numero_oab: "12345", uf_oab: "DF" } },
      { advogado: { nome: "ADVOGADO TESTE", numero_oab: "12345", uf_oab: "DF" } },
    ],
  };

  describe("filtros e cadernos confirmados no OpenAPI do DJEN", () => {
    const mk = (fetchImpl: unknown) => new DjenClient(config, fetchImpl as typeof fetch);
    const q = (call: unknown[]) => new URL(call[0] as string).searchParams;

    it("envia numeroProcesso normalizado, janela de datas e meio", async () => {
      const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { count: 0, items: [] }));
      await mk(fetchImpl).search({ numeroProcesso: "0730239-66.2026.8.07.0000", dataInicio: "2026-11-01", dataFim: "2026-11-12", meio: "D" });
      const p = q(fetchImpl.mock.calls[0]!);
      expect(p.get("numeroProcesso")).toBe("07302396620268070000");
      expect(p.get("dataDisponibilizacaoInicio")).toBe("2026-11-01");
      expect(p.get("dataDisponibilizacaoFim")).toBe("2026-11-12");
      expect(p.get("meio")).toBe("D");
    });

    it("valida datas, ordem da janela e número fora do TJDFT", async () => {
      const c = mk(vi.fn());
      await expect(c.search({ numeroProcesso: "07302396620268070000", dataInicio: "01/11/2026" })).rejects.toThrow(/yyyy-mm-dd/);
      await expect(c.search({ numeroProcesso: "07302396620268070000", dataInicio: "2026-11-10", dataFim: "2026-11-01" })).rejects.toThrow(/anterior/);
      await expect(c.search({ numeroProcesso: "07302396620268260000" })).rejects.toThrow(/TJDFT/);
    });

    it("collect para ao esgotar a janela de taxa informada pela fonte e indica onde retomar", async () => {
      const limited = () =>
        new Response(JSON.stringify({ count: 500, items: [{ ...item, id: 1 }] }), { status: 200, headers: { "x-ratelimit-limit": "20", "x-ratelimit-remaining": "1" } });
      const fetchImpl = vi.fn().mockImplementation(async () => limited());
      const r = await mk(fetchImpl).collect({ numeroOab: "12345", ufOab: "DF" }, { pausaMs: 1 });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(r.motivoParada).toBe("limite-de-taxa");
      expect(r.proximaPagina).toBe(2);
      expect(r.completa).toBe(false);
    });

    it("lê a data do último envio do TJDFT", async () => {
      const body = [{ uf: "DF", instituicoes: [{ sigla: "TRF1", dataUltimoEnvio: "01/01/2026" }, { sigla: "TJDFT", dataUltimoEnvio: "12/11/2026" }] }];
      const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, body));
      const r = await mk(fetchImpl).ultimoEnvio();
      expect(r.dataUltimoEnvio).toBe("12/11/2026");
      expect(fetchImpl.mock.calls[0]![0]).toBe("https://djen.test/comunicacao/tribunal");
    });

    describe("caderno diário", () => {
      const bytes = new TextEncoder().encode("conteudo-sintetico");
      const hash = "5d7e0f3a6b5e5a2f3a1c3d6d6a9b8f1f2e4c6a8b0d2f4e6a8c0e2a4c6e8a0c2e";
      const meta = (over: Record<string, unknown> = {}) => ({
        sigla_tribunal: "TJDFT", meio: "D", status: "Processado", versao: 1, data: "2026-11-11", total_comunicacoes: 2, numero_paginas: 1,
        tamanho_bytes: bytes.length, hash, url: "https://files.test/x?sig=abc", ...over,
      });

      it("devolve metadados normalizados e consulta o caminho correto", async () => {
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, meta()));
        const r = await mk(fetchImpl).cadernoInfo("2026-11-11", "D");
        expect(fetchImpl.mock.calls[0]![0]).toBe("https://djen.test/caderno/TJDFT/2026-11-11/D");
        expect(r.caderno).toMatchObject({ status: "Processado", totalComunicacoes: 2, versao: "1" });
        await expect(mk(vi.fn()).cadernoInfo("11/11/2026", "D")).rejects.toThrow(LabInputError);
      });

      it("baixa e confere SHA-256 e tamanho; recusa divergência e caderno não processado", async () => {
        const { createHash } = await import("node:crypto");
        const real = createHash("sha256").update(bytes).digest("hex");
        const ok = vi.fn().mockResolvedValue(new Response(bytes, { status: 200 }));
        const caderno = (await mk(vi.fn().mockResolvedValue(jsonResponse(200, meta({ hash: real })))).cadernoInfo("2026-11-11", "D")).caderno!;
        expect((await mk(ok).baixarCaderno(caderno)).sha256).toBe(real);

        const wrong = { ...caderno, hash };
        await expect(mk(vi.fn().mockResolvedValue(new Response(bytes, { status: 200 }))).baixarCaderno(wrong)).rejects.toThrow(/SHA-256/);
        await expect(mk(vi.fn()).baixarCaderno({ ...caderno, status: "Em processamento" })).rejects.toThrow(/processado/);
      });
    });
  });

  describe("collect (coleta paginada)", () => {
    const oab = { numeroOab: "12345", ufOab: "DF" };
    const opts = { pausaMs: 1 };
    const page = (ids: number[], count: number) => jsonResponse(200, { count, items: ids.map((id) => ({ ...item, id })) });
    const pageOf = (url: string) => new URL(url).searchParams.get("pagina");

    it("percorre as páginas em série até o total e marca a coleta como completa", async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(page([1, 2, 3, 4, 5], 12))
        .mockResolvedValueOnce(page([6, 7, 8, 9, 10], 12))
        .mockResolvedValueOnce(page([11, 12], 12));
      const r = await new DjenClient(config, fetchImpl as unknown as typeof fetch).collect(oab, opts);
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      expect(fetchImpl.mock.calls.map((c) => pageOf(c[0] as string))).toEqual(["1", "2", "3"]);
      expect(r.coletadas).toBe(12);
      expect(r.completa).toBe(true);
      expect(r.motivoParada).toBe("completo");
    });

    it("deduplica comunicações repetidas entre páginas", async () => {
      const fetchImpl = vi.fn().mockResolvedValueOnce(page([1, 2, 3, 4, 5], 7)).mockResolvedValueOnce(page([5, 6], 7));
      const r = await new DjenClient(config, fetchImpl as unknown as typeof fetch).collect(oab, opts);
      expect(r.comunicacoes.map((c) => c.id)).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it("interrompe no 429 sem insistir e não apresenta a coleta como completa", async () => {
      const fetchImpl = vi.fn().mockResolvedValueOnce(page([1, 2, 3, 4, 5], 50)).mockResolvedValueOnce(jsonResponse(429, { message: "rate" }));
      const r = await new DjenClient({ ...config, maxRetries: 3 }, fetchImpl as unknown as typeof fetch).collect(oab, opts);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(r.motivoParada).toBe("falha");
      expect(r.falha?.code).toBe("RATE_LIMITED");
      expect(r.completa).toBe(false);
      expect(r.coletadas).toBe(5);
    });

    it("respeita o limite de páginas e usa 100 por página quando pedido", async () => {
      const fetchImpl = vi.fn().mockImplementation(async () => page([1], 1000));
      const r = await new DjenClient(config, fetchImpl as unknown as typeof fetch).collect(oab, { ...opts, maxPaginas: 2, itensPorPagina: 100 });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(new URL(fetchImpl.mock.calls[0]![0] as string).searchParams.get("itensPorPagina")).toBe("100");
      expect(r.motivoParada).toBe("limite-de-paginas");
      expect(r.completa).toBe(false);
    });

    it("não declara completa quando a fonte trunca o total em 10.000", async () => {
      const fetchImpl = vi.fn().mockResolvedValue(page([], 10_000));
      const r = await new DjenClient(config, fetchImpl as unknown as typeof fetch).collect(oab, opts);
      expect(r.totalTruncado).toBe(true);
      expect(r.completa).toBe(false);
    });
  });

  it("exige OAB com UF ou nome e valida formato", async () => {
    const client = new DjenClient(config, vi.fn() as unknown as typeof fetch);
    await expect(client.search({})).rejects.toBeInstanceOf(LabInputError);
    await expect(client.search({ numeroOab: "12345" })).rejects.toThrow(/juntos/);
    await expect(client.search({ numeroOab: "abc", ufOab: "DF" })).rejects.toBeInstanceOf(LabInputError);
    await expect(client.search({ nomeAdvogado: "abc" })).rejects.toThrow(/5 caracteres/);
  });

  it("faz GET fixando TJDFT e página mínima, sem corpo, e normaliza advogados sem duplicar", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ status: "success", count: 1, items: [item] }), { status: 200, headers: { "x-ratelimit-limit": "20", "x-ratelimit-remaining": "19" } }));
    const r = await new DjenClient(config, fetchImpl as unknown as typeof fetch).search({ numeroOab: "12345", ufOab: "df" });
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const params = new URL(url).searchParams;
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(Object.fromEntries(params)).toEqual({ siglaTribunal: "TJDFT", pagina: "1", itensPorPagina: String(DJEN_PAGE_SIZE), numeroOab: "12345", ufOab: "DF" });
    expect(r.total).toBe(1);
    expect(r.totalTruncado).toBe(false);
    expect(r.upstream.rateLimit).toEqual({ limit: 20, remaining: 19 });
    expect(r.comunicacoes[0]!.advogados).toEqual([{ nome: "ADVOGADO TESTE", oab: "12345", uf: "DF" }]);
    expect(r.comunicacoes[0]!.destinatarios).toEqual([{ nome: "PARTE TESTE", polo: "A" }]);
  });

  it("descarta e conta itens de outro tribunal", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { count: 2, items: [item, { ...item, id: 2, siglaTribunal: "TJSP" }] }));
    const r = await new DjenClient(config, fetchImpl as unknown as typeof fetch).search({ nomeAdvogado: "Advogado Teste" });
    expect(r.comunicacoes).toHaveLength(1);
    expect(r.foraDoEscopo).toBe(1);
  });

  it("não repete automaticamente após 429 e devolve o erro real", async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => jsonResponse(429, { message: "rate" }));
    const r = await new DjenClient({ ...config, maxRetries: 3 }, fetchImpl as unknown as typeof fetch).search({ nomeAdvogado: "Advogado Teste" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(r.upstream.failure?.code).toBe("RATE_LIMITED");
    expect(r.comunicacoes).toEqual([]);
  });
});
