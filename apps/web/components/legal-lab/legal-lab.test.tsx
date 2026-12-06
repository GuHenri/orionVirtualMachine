import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatajudPanel } from "./DatajudPanel";
import { DjenPanel } from "./DjenPanel";
import { JurisprudenciaPanel } from "./JurisprudenciaPanel";
import { formatBrasiliaDay, formatCnj, formatSourceDate } from "./format";
import { describeOrionError } from "./useLabQuery";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Fixtures sintéticas (formato das respostas), sem dados judiciais reais.
const upstream = { httpStatus: 200, durationMs: 1234, attempts: 1, rawText: "" };

function stubFetch(status: number, body: unknown) {
  const fn = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("format", () => {
  it("formata datas e número CNJ", () => {
    expect(formatSourceDate("2023-01-02T03:04:05")).toBe("02/01/2023 03:04");
    expect(formatSourceDate(null)).toBe("—");
    expect(formatBrasiliaDay("2026-10-22T03:00:00.000Z")).toBe("22/10/2026");
    expect(formatCnj("00000001520258070001")).toBe("0000000-15.2025.8.07.0001");
  });
  it("mapeia erros do Orion", () => {
    expect(describeOrionError(401, { code: "UNAUTHENTICATED" }).message).toMatch(/Sessão/);
    expect(describeOrionError(403, { code: "LAB_DISABLED" }).message).toMatch(/desabilitado/);
  });
});

describe("DatajudPanel", () => {
  it("exibe status, total, campos ausentes e movimentações", async () => {
    const fetchMock = stubFetch(200, {
      source: "datajud",
      query: { numeroProcesso: "00000001520258070001" },
      upstream,
      total: 1,
      parcial: null,
      raw: { hits: {} },
      processos: [
        {
          id: "X",
          numeroProcesso: "00000001520258070001",
          tribunal: "TJDFT",
          grau: "G2",
          classe: "Apelação",
          assuntos: [],
          orgaoJulgador: null,
          dataAjuizamento: "2025-08-14T13:56:04",
          nivelSigilo: 0,
          sistema: "PJe",
          dataHoraUltimaAtualizacao: null,
          movimentos: [{ data: "2025-08-14T13:56:04.000Z", codigo: 26, descricao: "Distribuição" }],
          camposAusentes: ["assuntos", "orgaoJulgador"],
        },
      ],
    });
    render(<DatajudPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Consultar DataJud/ }));
    await waitFor(() => expect(screen.getByText("Status HTTP real")).toBeTruthy());
    expect(screen.getByText("200")).toBeTruthy();
    expect(screen.getByText("1.23 s")).toBeTruthy();
    expect(screen.getByText("Distribuição")).toBeTruthy();
    expect(screen.getByText(/assuntos, órgão julgador/)).toBeTruthy();
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ numeroProcesso: "0731834-60.2023.8.07.0015" });
  });

  it("avisa resposta parcial em vez de afirmar que não existe", async () => {
    stubFetch(200, {
      source: "datajud",
      query: { numeroProcesso: "00000001520258070001" },
      upstream,
      total: 0,
      processos: [],
      parcial: { shardsTotal: 3, shardsFalhos: 2, timedOut: false },
      raw: {},
    });
    render(<DatajudPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Consultar DataJud/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Resposta parcial/));
    expect(screen.queryByText(/Nenhum processo encontrado/)).toBeNull();
  });

  it("mostra erro real da fonte (429) sem inventar resultado", async () => {
    stubFetch(200, {
      source: "datajud",
      query: { numeroProcesso: "00000001520258070001" },
      upstream: { ...upstream, httpStatus: 429, attempts: 2, failure: { code: "RATE_LIMITED", message: "A fonte limitou as requisições (429): tente novamente em instantes." } },
      total: null,
      processos: [],
      parcial: null,
      raw: "rejected",
    });
    render(<DatajudPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Consultar DataJud/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/429/));
    expect(screen.queryByText(/Nenhum processo encontrado/)).toBeNull();
  });

  it("mostra erro do Orion quando a sessão é inválida", async () => {
    stubFetch(401, { code: "UNAUTHENTICATED", message: "Sessão ausente" });
    render(<DatajudPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Consultar DataJud/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Entre no Orion/));
  });
});

describe("DjenPanel", () => {
  const comunicacao = {
    id: 1,
    numeroProcesso: "00000001520258070001",
    numeroProcessoMascara: "0000000-15.2025.8.07.0001",
    dataDisponibilizacao: "2026-10-28",
    tribunal: "TJDFT",
    tipoComunicacao: "Intimação",
    tipoDocumento: "Despacho",
    meio: "Diário de Justiça Eletrônico Nacional",
    orgao: "ÓRGÃO TESTE",
    classe: "CLASSE TESTE",
    texto: "TEOR DE TESTE",
    link: "https://exemplo.test/teor",
    destinatarios: [{ nome: "PARTE TESTE", polo: "A" }],
    advogados: [{ nome: "ADVOGADO TESTE", oab: "12345", uf: "DF" }],
    raw: { id: 1 },
  };

  it("envia só o critério preenchido e exibe advogados, polo e aviso de cobertura parcial", async () => {
    const fetchMock = stubFetch(200, {
      source: "djen",
      upstream: { ...upstream, rateLimit: { limit: 20, remaining: 19 } },
      total: 10000,
      totalTruncado: true,
      pagina: 1,
      itensPorPagina: 5,
      foraDoEscopo: 0,
      comunicacoes: [comunicacao],
      raw: {},
    });
    render(<DjenPanel />);
    expect(screen.getByRole("note").textContent).toMatch(/Cobertura parcial/);
    fireEvent.change(screen.getByLabelText("Número da OAB"), { target: { value: "12345" } });
    fireEvent.click(screen.getByRole("button", { name: /Consultar DJEN/ }));
    await waitFor(() => expect(screen.getByText("TEOR DE TESTE")).toBeTruthy());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ numeroOab: "12345", ufOab: "DF", pagina: 1 });
    expect(screen.getByText(/ADVOGADO TESTE — OAB 12345\/DF/)).toBeTruthy();
    expect(screen.getByText(/PARTE TESTE \(Ativo\)/)).toBeTruthy();
    expect(screen.getByText(/limite da fonte: 10.000/)).toBeTruthy();
    expect(screen.getByText("19 de 20 restantes")).toBeTruthy();
  });

  describe("detalhe do processo ao clicar no número", () => {
    const cobertura = {
      djen: { status: "ok", httpStatus: 200, durationMs: 10, attempts: 1, mensagem: "Dados retornados pela fonte." },
      datajud: { status: "ok", httpStatus: 200, durationMs: 10, attempts: 1, mensagem: "Dados retornados pela fonte." },
      jurisprudencia: { status: "sem-dados", httpStatus: 200, durationMs: 10, attempts: 1, mensagem: "A fonte respondeu sem resultados para este processo." },
    };
    const detalhe = {
      numero: "00000001520258070001",
      mascara: "0000000-15.2025.8.07.0001",
      cobertura,
      datajud: { processos: [] },
      movimentacoes: [
        { grau: "G1", data: "2025-03-02T00:00:00.000Z", codigo: 2, descricao: "MOV RECENTE" },
        { grau: "G1", data: "2025-01-02T00:00:00.000Z", codigo: 1, descricao: "MOV ANTIGA" },
      ],
      publicacoes: [],
      decisoes: [],
      raw: { djen: [], datajud: {}, jurisprudencia: {} },
    };
    const lista = (comunicacoes: unknown[]) => ({
      source: "djen",
      upstream,
      total: comunicacoes.length,
      totalTruncado: false,
      pagina: 1,
      itensPorPagina: 5,
      foraDoEscopo: 0,
      comunicacoes,
      raw: {},
    });

    /** POST /djen devolve a lista; GET .../explorador/processos/:n devolve `detalhe` (ou o status pedido). */
    function stubRotas(comunicacoes: unknown[], detalheStatus = 200, detalheBody: unknown = detalhe) {
      const fn = vi.fn().mockImplementation(async (url: string) =>
        String(url).includes("/explorador/processos/")
          ? new Response(JSON.stringify(detalheBody), { status: detalheStatus })
          : new Response(JSON.stringify(lista(comunicacoes)), { status: 200 }),
      );
      vi.stubGlobal("fetch", fn);
      return fn;
    }
    async function consultar() {
      render(<DjenPanel />);
      fireEvent.change(screen.getByLabelText("Número da OAB"), { target: { value: "12345" } });
      fireEvent.click(screen.getByRole("button", { name: /Consultar DJEN/ }));
      await waitFor(() => expect(screen.getByText("TEOR DE TESTE")).toBeTruthy());
    }

    it("abre o detalhe já coletado dentro do card e fecha ao clicar de novo", async () => {
      const fetchMock = stubRotas([comunicacao]);
      await consultar();
      const botao = screen.getByRole("button", { name: /Abrir processo 0000000-15\.2025\.8\.07\.0001/ });
      expect(botao.getAttribute("aria-expanded")).toBe("false");

      fireEvent.click(botao);
      await waitFor(() => expect(screen.getByRole("heading", { name: /Processo 0000000-15\.2025\.8\.07\.0001/ })).toBeTruthy());
      expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/bff/lab/explorador/processos/00000001520258070001")).toBe(true);
      expect(screen.getByRole("tab", { name: "Movimentações (2)" })).toBeTruthy();
      expect(screen.getByRole("button", { name: /Fechar processo/ }).getAttribute("aria-expanded")).toBe("true");

      fireEvent.click(screen.getByRole("button", { name: /Fechar processo/ }));
      expect(screen.queryByRole("tab", { name: /Movimentações/ })).toBeNull();
    });

    it("mostra a mensagem da API e a dica quando o processo não consta nos dados coletados", async () => {
      stubRotas([comunicacao], 404, { code: "NOT_FOUND", message: "Processo não consta nos dados coletados." });
      await consultar();
      fireEvent.click(screen.getByRole("button", { name: /Abrir processo/ }));
      await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/não consta nos dados coletados/));
      expect(screen.getByText(/use a aba Processos — DataJud/)).toBeTruthy();
    });

    it("sem número de processo o título não é botão", async () => {
      stubRotas([{ ...comunicacao, numeroProcesso: null, numeroProcessoMascara: null }]);
      await consultar();
      expect(screen.queryByRole("button", { name: /Abrir processo/ })).toBeNull();
    });
  });

  it("pré-preenche OAB e UF a partir das variáveis de ambiente de desenvolvimento", () => {
    vi.stubEnv("NEXT_PUBLIC_LAB_DEFAULT_OAB", "99999");
    vi.stubEnv("NEXT_PUBLIC_LAB_DEFAULT_UF", "go");
    render(<DjenPanel />);
    expect((screen.getByLabelText("Número da OAB") as HTMLInputElement).value).toBe("99999");
    expect((screen.getByLabelText("UF da OAB") as HTMLInputElement).value).toBe("GO");
    vi.unstubAllEnvs();
  });

  it("sem variáveis, o número da OAB começa vazio e a UF é DF", () => {
    render(<DjenPanel />);
    expect((screen.getByLabelText("Número da OAB") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("UF da OAB") as HTMLInputElement).value).toBe("DF");
  });

  it("mostra erro de validação do Orion quando faltam critérios", async () => {
    stubFetch(400, { code: "VALIDATION_ERROR", message: "Informe OAB com UF ou o nome do advogado." });
    render(<DjenPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Consultar DJEN/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Falha no Orion|Informe OAB/));
  });
});

describe("JurisprudenciaPanel", () => {
  const decisao = {
    uuid: "u1",
    processo: "0000001-52.2025.8.07.0001",
    base: "acordaos",
    subbase: "acordaos",
    ementa: "EMENTA DE TESTE",
    decisao: "NEGAR PROVIMENTO",
    relator: "RELATOR TESTE",
    orgaoJulgador: "1ª TURMA TESTE",
    dataJulgamento: "2026-10-22T03:00:00.000Z",
    dataPublicacao: "2026-10-28T22:50:27.000Z",
    possuiInteiroTeor: true,
    inteiroTeor: null,
    segredoJustica: false,
    raw: { uuid: "u1" },
  };

  it("exibe decisão, avisa inteiro teor não entregue e pagina", async () => {
    const fetchMock = stubFetch(200, {
      source: "tjdft-jurisprudencia",
      upstream,
      total: 25,
      pagina: 0,
      tamanho: 10,
      decisoes: [decisao],
      raw: {},
    });
    render(<JurisprudenciaPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Pesquisar jurisprudência/ }));
    await waitFor(() => expect(screen.getByText("EMENTA DE TESTE")).toBeTruthy());
    expect(screen.getByText("RELATOR TESTE")).toBeTruthy();
    expect(screen.getByText("22/10/2026")).toBeTruthy();
    expect(screen.getByText(/não o entregou nesta resposta/)).toBeTruthy();
    expect(screen.getByText("Página 1 de 3")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Próxima" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toMatchObject({ pagina: 1, tamanho: 10, query: "Dano moral" });
  });

  it("mostra erro 400 real da fonte", async () => {
    stubFetch(200, {
      source: "tjdft-jurisprudencia",
      upstream: { ...upstream, httpStatus: 400, failure: { code: "BAD_REQUEST", message: "A fonte rejeitou a consulta (400): parâmetros inválidos." } },
      total: null,
      pagina: 0,
      tamanho: 10,
      decisoes: [],
      raw: { message: ["x"] },
    });
    render(<JurisprudenciaPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Pesquisar jurisprudência/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/400/));
  });
});
