import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExplorerView } from "./ExplorerView";
import { maskName, maskOab } from "./privacy";
import type { Coverage, Dataset, ProcessDetail } from "./types";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Fixtures sintéticas: formato do que o backend devolve, sem dados reais.
const cov = (status: Coverage["status"], extra: Partial<Coverage> = {}): Coverage => ({
  status,
  httpStatus: 200,
  durationMs: 1000,
  attempts: 1,
  mensagem:
    status === "ok"
      ? "Dados retornados pela fonte."
      : status === "sem-dados"
        ? "A fonte respondeu sem resultados para este processo."
        : "mensagem",
  ...extra,
});

const dataset: Dataset = {
  overview: {
    geradoEm: "2026-10-29T00:33:00Z",
    consulta: { oab: "12345", uf: "DF", nomeAdvogado: "FULANO DE TAL SILVA" },
    comunicacoesNaFonte: 362,
    comunicacoesColetadas: 10,
    processos: 2,
    movimentacoes: 3,
    decisoes: 1,
    integracoes: {
      djen: { consultas: 2, ok: 2, semDados: 0, parcial: 0, erro: 0, timeout: 0 },
      datajud: { consultas: 2, ok: 1, semDados: 0, parcial: 0, erro: 0, timeout: 1 },
      jurisprudencia: { consultas: 2, ok: 1, semDados: 1, parcial: 0, erro: 0, timeout: 0 },
    },
  },
  processos: [
    {
      numero: "00000001520258070001",
      mascara: "0000000-15.2025.8.07.0001",
      classe: { valor: "CLASSE DATAJUD", fonte: "datajud" },
      orgaoJulgador: { valor: "VARA DATAJUD", fonte: "datajud" },
      graus: ["G1"],
      ultimaPublicacao: { data: "2026-10-01", tipo: "Intimação" },
      contagens: { publicacoes: 1, movimentacoes: 3, decisoes: 1 },
      cobertura: { djen: cov("ok"), datajud: cov("ok"), jurisprudencia: cov("ok") },
    },
    {
      numero: "00000002520258070001",
      mascara: "0000000-25.2025.8.07.0001",
      classe: { valor: "CLASSE DJEN", fonte: "djen" },
      orgaoJulgador: null,
      graus: [],
      ultimaPublicacao: { data: "2026-10-02", tipo: "Edital" },
      contagens: { publicacoes: 1, movimentacoes: 0, decisoes: 0 },
      cobertura: {
        djen: cov("ok"),
        datajud: cov("timeout", { httpStatus: null, mensagem: "Tempo limite excedido (60 s)", tentativaAnterior: "Tentativa anterior: RATE_LIMITED (HTTP 429)." }),
        jurisprudencia: cov("sem-dados"),
      },
    },
  ],
};

const detail1: ProcessDetail = {
  numero: "00000001520258070001",
  mascara: "0000000-15.2025.8.07.0001",
  cobertura: dataset.processos[0]!.cobertura,
  datajud: {
    processos: [
      { id: "X", grau: "G1", tribunal: "TJDFT", classe: "CLASSE DATAJUD", assuntos: ["ASSUNTO X"], orgaoJulgador: "VARA DATAJUD", dataAjuizamento: "2025-01-01T10:00:00", dataHoraUltimaAtualizacao: null, nivelSigilo: 0, sistema: "PJe", formato: null },
    ],
  },
  movimentacoes: [
    { grau: "G1", data: "2025-03-02T00:00:00.000Z", codigo: 2, descricao: "MOV RECENTE" },
    { grau: "G1", data: "2025-01-02T00:00:00.000Z", codigo: 1, descricao: "MOV ANTIGA" },
  ],
  publicacoes: [
    {
      id: 1,
      numeroProcesso: "00000001520258070001",
      dataDisponibilizacao: "2026-10-01",
      tipoComunicacao: "Intimação",
      tipoDocumento: "Despacho",
      meio: "Diário",
      orgao: "VARA DJEN",
      classe: "CLASSE DJEN",
      texto: "TEOR COM NOME SENSIVEL",
      link: "https://exemplo.test/teor",
      destinatarios: [{ nome: "MARIA DA SILVA SANTOS", polo: "A" }],
      advogados: [{ nome: "FULANO DE TAL SILVA", oab: "12345", uf: "DF" }],
    },
  ],
  decisoes: [
    {
      uuid: "u1",
      base: "acordaos",
      subbase: "acordaos",
      ementa: "EMENTA DE TESTE",
      decisao: "NEGAR PROVIMENTO",
      relator: "DES. RELATOR",
      orgaoJulgador: "1ª TURMA",
      dataJulgamento: "2026-10-22T03:00:00.000Z",
      dataPublicacao: "2026-10-28T22:50:27.000Z",
      possuiInteiroTeor: true,
      inteiroTeor: null,
      segredoJustica: false,
    },
  ],
  raw: { djen: [{ id: 1 }], datajud: { hits: { total: 1 } }, jurisprudencia: { registros: [1] } },
};

const detail2: ProcessDetail = {
  ...detail1,
  numero: "00000002520258070001",
  mascara: "0000000-25.2025.8.07.0001",
  cobertura: dataset.processos[1]!.cobertura,
  datajud: { processos: [] },
  movimentacoes: [],
  decisoes: [],
};

function stub() {
  const fn = vi.fn(async (url: string) => {
    const body = url.endsWith("/explorador") ? dataset : url.includes("0000000152") ? detail1 : url.includes("0000000252") ? detail2 : null;
    return new Response(JSON.stringify(body ?? { code: "NOT_FOUND" }), { status: body ? 200 : 404 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

async function open(mascara: string) {
  render(<ExplorerView />);
  await waitFor(() => expect(screen.getByRole("button", { name: `Abrir processo ${mascara}` })).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: `Abrir processo ${mascara}` }));
  await waitFor(() => expect(screen.getByRole("tablist", { name: "Detalhes do processo" })).toBeTruthy());
}

describe("privacy helpers", () => {
  it("reduz nomes a iniciais e esconde o início da OAB", () => {
    expect(maskName("FULANO DE TAL SILVA", true)).toBe("F. T. S.");
    expect(maskName("FULANO DE TAL SILVA", false)).toBe("FULANO DE TAL SILVA");
    expect(maskName(null, true)).toBe("não informado");
    expect(maskOab("12345", true)).toBe("••345");
  });
});

describe("ExplorerView", () => {
  it("mostra visão geral, lista e cobertura por fonte sem consultar APIs externas", async () => {
    const fetchMock = stub();
    render(<ExplorerView />);
    await waitFor(() => expect(screen.getByText("Visão geral")).toBeTruthy());
    expect(screen.getByText("de 362 na fonte")).toBeTruthy();
    expect(screen.getAllByText("1 de 2 processos com dados", { exact: false }).length).toBe(2);
    expect(screen.getByText("2 de 2 processos com dados", { exact: false })).toBeTruthy();
    const table = screen.getByRole("list", { name: "Processos coletados" });
    expect(within(table).getByText("CLASSE DJEN")).toBeTruthy();
    expect(within(table).getAllByText("Timeout").length).toBe(1);
    expect(within(table).getAllByText("Sem dados").length).toBe(1);
    // só leituras do próprio BFF
    expect(fetchMock.mock.calls.every(([u]) => String(u).startsWith("/api/bff/lab/explorador"))).toBe(true);
  });

  it("modo privacidade (padrão) oculta nomes, teor e JSON; desligar exibe", async () => {
    stub();
    await open("0000000-15.2025.8.07.0001");

    // Resumo
    expect(screen.queryByText(/MARIA DA SILVA/)).toBeNull();
    expect(screen.getByText(/M\. S\. S\./)).toBeTruthy();
    expect(screen.getAllByText(/OAB ••345\/DF/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/FULANO DE TAL/)).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /Publicações/ }));
    expect(screen.queryByText(/TEOR COM NOME SENSIVEL/)).toBeNull();
    expect(screen.getByText(/oculto\(s\) no modo privacidade/)).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Dados originais" }));
    expect(screen.getByText(/JSON original contém dados pessoais/)).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/Modo privacidade/));
    fireEvent.click(screen.getByRole("tab", { name: /Publicações/ }));
    expect(screen.getByText(/TEOR COM NOME SENSIVEL/)).toBeTruthy();
    expect(screen.getByText(/MARIA DA SILVA SANTOS/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Dados originais" }));
    expect(screen.getByText(/JSON original — DataJud/)).toBeTruthy();
  });

  it("exibe movimentações em ordem cronológica alternável, com a fonte DataJud", async () => {
    stub();
    await open("0000000-15.2025.8.07.0001");
    fireEvent.click(screen.getByRole("tab", { name: /Movimentações/ }));
    const items = () => within(screen.getByRole("list", { name: "Linha do tempo de movimentações" })).getAllByRole("listitem").map((li) => li.textContent);
    expect(items()[0]).toMatch(/MOV RECENTE/);
    fireEvent.click(screen.getByRole("button", { name: /Ordem:/ }));
    expect(items()[0]).toMatch(/MOV ANTIGA/);
  });

  it("mostra a decisão com ementa e avisa quando o inteiro teor não foi entregue", async () => {
    stub();
    await open("0000000-15.2025.8.07.0001");
    fireEvent.click(screen.getByRole("tab", { name: /Decisões/ }));
    expect(screen.getByText("EMENTA DE TESTE")).toBeTruthy();
    expect(screen.getByText("NEGAR PROVIMENTO")).toBeTruthy();
    expect(screen.getByText("22/10/2026")).toBeTruthy();
    expect(screen.getByText(/não o entregou na consulta/)).toBeTruthy();
  });

  it("indica timeout do DataJud no processo sem inventar dados", async () => {
    stub();
    await open("0000000-25.2025.8.07.0001");
    const strip = screen.getByLabelText("Cobertura por fonte");
    expect(within(strip).getByText(/Tempo limite excedido/)).toBeTruthy();
    expect(within(strip).getByText(/Tentativa anterior: RATE_LIMITED/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Movimentações/ }));
    expect(screen.getByRole("status").textContent).toMatch(/Tempo limite/);
    fireEvent.click(screen.getByRole("tab", { name: /Decisões/ }));
    expect(screen.getByRole("status").textContent).toMatch(/sem resultados/);
  });

  it("mostra erro do Orion quando os dados coletados não existem", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code: "EVIDENCE_NOT_FOUND", message: "Arquivos de evidência não encontrados." }), { status: 404 })));
    render(<ExplorerView />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/EVIDENCE_NOT_FOUND|Falha no Orion|Arquivos/));
  });

  it("abre direto o processo recebido (vindo do Mission Control)", async () => {
    stub();
    render(<ExplorerView initialSelected="00000002520258070001" />);
    await waitFor(() => expect(screen.getByRole("tablist", { name: "Detalhes do processo" })).toBeTruthy());
    expect(screen.getByRole("heading", { name: /Processo 0000000-25\.2025\.8\.07\.0001/ })).toBeTruthy();
  });
});
