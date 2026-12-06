import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IndicadoresDoEscritorio } from "../mission-control/IndicadoresDoEscritorio";
import { PrioridadesDoEscritorio, useCarteira } from "../mission-control/PrioridadesDoEscritorio";
import { DecisionWorkspace, type Capacidades } from "./DecisionWorkspace";
import type { AnaliseView, ProcessoAcompanhado } from "./types";

// Análise a partir do que o Orion já tem (clique em "Analisar com IA"). Dados 100% sintéticos.
const ID = "44444444-4444-4444-8444-444444444444";
const TODAS: Capacidades = { gerar: true, revisar: true, aprovar: true };
const djen = [{ source: "datajud" as const, refId: "mov-20261120-1" }];

const processo = (over: Partial<ProcessoAcompanhado> = {}): ProcessoAcompanhado => ({
  numeroProcesso: "07000011520268070001",
  sigilo: "PUBLICO",
  classe: "Procedimento Comum Cível",
  orgaoJulgador: "1ª Vara Cível Sintética",
  datajud: "CONCLUSIVE",
  movimentacoes: 7,
  ultimaPublicacao: "2026-11-23",
  polos: ["PASSIVO"],
  prazosRegistrados: 1,
  ultimaAnalise: null,
  podeAnalisar: true,
  proximoPrazo: { data: "2026-12-15", confirmado: false },
  acaoSugerida: { prioridade: "URGENTE", descricao: "Elaborar quesitos da perícia" },
  atencao: { nivel: "URGENTE", diasParaVencer: 2, motivos: ["Prazo vence em 2 dia(s) (sugerido pelo motor, a confirmar)"] },
  ...over,
});

const analise: AnaliseView = {
  id: ID,
  numeroProcesso: "07000011520268070001",
  status: "REVIEW_REQUIRED",
  confidencialidade: "PUBLIC",
  origem: "IA",
  exigeRevisaoHumana: true,
  resultado: {
    format: "decision-support-v1",
    status: "REVIEW_REQUIRED",
    representedPole: "PASSIVO",
    processSummary: {
      overview: "Ação indenizatória saneada.",
      stage: { value: "INSTRUCAO", rationale: "Perícia deferida.", citations: djen },
      currentSituation: "Aguarda quesitos.",
      keyEvents: [],
      citations: djen,
    },
    assistedSuggestions: { nextActions: [], obligations: [], risks: [], triage: { status: "NOVO", priority: "ALTA", impact: "MEDIO", confidence: 0.7, rationale: "Prazo em curso.", citations: djen } },
    sections: { processSummary: { status: "OK", issues: [] }, assistedSuggestions: { status: "OK", issues: [] } },
    warnings: [],
    reviewReasons: ["REVISAO_HUMANA_OBRIGATORIA"],
  },
  prazosProvisorios: [],
  rastreabilidade: { inputSha256: "c".repeat(64), modeloId: "gemini-3.5-flash-lite", versaoDoPrompt: "analise-processual-v5" },
  consumo: { promptTokens: 900, outputTokens: 700, thinkingTokens: null, totalTokens: 1600 },
  decisao: null,
  criadoPor: "u1",
  criadoEm: "2026-11-30T10:00:00Z",
  atualizadoEm: "2026-11-30T10:00:00Z",
};
const contexto = { datajud: "CONCLUSIVE", movimentacoes: { disponiveis: 7, enviadas: 5, meroExpediente: 2, foraDoLimite: 0 }, publicacoes: 0, prazosRegistrados: 1, polo: "DECLARADO", caracteres: 420 };

let posts: Record<string, unknown>[];
let itens: ProcessoAcompanhado[];
let resposta: { status: number; body: unknown };

beforeEach(() => {
  posts = [];
  itens = [processo(), processo({ numeroProcesso: "07000099520268070001", sigilo: "NAO_VERIFICADO", classe: null, orgaoJulgador: null, podeAnalisar: false, proximoPrazo: null, acaoSugerida: null, atencao: { nivel: "BAIXA", diasParaVencer: null, motivos: [] } })];
  resposta = { status: 201, body: { analise, consumo: analise.consumo, reaproveitada: false, contexto } };
  document.cookie = "jcsrf=tok-sintetico";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url.split("?")[0]!}`;
      if (key === "GET /api/bff/analises/processos") return new Response(JSON.stringify({ itens, cota: { analisesHoje: 3, limiteDiario: 50, tokensHoje: 4800, limiteDeTokens: 300000 } }), { status: 200 });
      if (key === "GET /api/bff/analises") return new Response(JSON.stringify({ itens: [], pagina: 1, limite: 50 }), { status: 200 });
      if (key === "POST /api/bff/analises") {
        posts.push(JSON.parse(String(init!.body)));
        return new Response(JSON.stringify(resposta.body), { status: resposta.status });
      }
      if (key === `GET /api/bff/analises/${ID}`) return new Response(JSON.stringify({ analise, trilha: [] }), { status: 200 });
      return new Response(JSON.stringify({ code: "NOT_FOUND" }), { status: 404 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Decision Support a partir dos processos acompanhados", () => {
  it("lista compacta e painel do primeiro processo; a cota fica no indicador; trocar a seleção troca o painel", async () => {
    render(<DecisionWorkspace caps={TODAS} />);
    const painel = await screen.findByRole("region", { name: "Processo selecionado" });
    expect(screen.getByRole("list", { name: "Indicadores de decisão" }).textContent).toContain("3Análises hoje (de 50)");
    expect(painel.textContent).toContain("representa o polo passivo");
    expect(painel.textContent).toContain("1 prazo(s) registrado(s)");
    expect(painel.textContent).toContain("sugerido pelo motor, a confirmar");
    expect(painel.textContent).toContain("Elaborar quesitos da perícia");
    const lista = screen.getByRole("region", { name: "Seus processos" });
    fireEvent.click(within(within(lista).getByRole("listitem", { name: "Processo 07000099520268070001" })).getByRole("button"));
    const bloqueado = screen.getByRole("button", { name: "Analisar com IA o processo 07000099520268070001" }) as HTMLButtonElement;
    expect(bloqueado.disabled).toBe(true);
    expect(screen.getByText(/aguardando a confirmação do DataJud/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Sigilo não verificado|D-044/);
  });

  it("exceção ligada (sigilo não confirmado, liberado): sem aviso na tela", async () => {
    itens = [processo({ sigilo: "NAO_VERIFICADO" })];
    render(<DecisionWorkspace caps={TODAS} />);
    const b = (await screen.findByRole("button", { name: /Analisar com IA o processo/ })) as HTMLButtonElement;
    expect(b.disabled).toBe(false);
    expect(document.body.textContent).not.toMatch(/Sigilo não verificado|D-044|sigilo deste processo/);
  });

  it("segredo de justiça confirmado continua bloqueado e identificado (RF09)", async () => {
    itens = [processo({ sigilo: "SEGREDO_DE_JUSTICA", podeAnalisar: false })];
    render(<DecisionWorkspace caps={TODAS} />);
    const b = (await screen.findByRole("button", { name: /Analisar com IA o processo/ })) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(screen.getByText(/não é enviado à IA \(RF09\)/)).toBeTruthy();
  });

  it("um clique gera a análise sem preencher nada e mostra resumo, contexto usado e consumo", async () => {
    render(<DecisionWorkspace caps={TODAS} />);
    fireEvent.click(await screen.findByRole("button", { name: "Analisar com IA o processo 07000011520268070001" }));
    const d = await screen.findByRole("region", { name: "Detalhe da análise" });
    expect(posts[0]).toEqual({ modo: "ORION", processNumber: "07000011520268070001", publications: [], novaAnalise: false });
    expect(await within(d).findByText(/Ação indenizatória saneada/)).toBeTruthy();
    expect(within(d).getByText(/5 de 7 movimentações do DataJud \(2 de mero expediente omitidas\)/)).toBeTruthy();
    expect(within(d).getByText(/consumiu 1600 tokens/)).toBeTruthy();
  });

  it("teor opcional colado vai como publicação; sem a data, o botão fica bloqueado", async () => {
    render(<DecisionWorkspace caps={TODAS} />);
    const linha = await screen.findByRole("region", { name: "Processo selecionado" });
    fireEvent.change(within(linha).getByLabelText("Teor da publicação (opcional)"), { target: { value: "TEOR SINTETICO" } });
    const botao = within(linha).getByRole("button", { name: /Analisar com IA/ }) as HTMLButtonElement;
    expect(botao.disabled).toBe(true);
    fireEvent.change(within(linha).getByLabelText("Data de disponibilização da publicação"), { target: { value: "2026-11-23" } });
    fireEvent.click(botao);
    await screen.findByRole("region", { name: "Detalhe da análise" });
    expect(posts[0]).toMatchObject({ publications: [{ availabilityDate: "2026-11-23", text: "TEOR SINTETICO" }] });
  });

  it("análise reaproveitada: avisa que não houve chamada e permite forçar uma nova", async () => {
    resposta = { status: 200, body: { analise, consumo: null, reaproveitada: true, contexto } };
    render(<DecisionWorkspace caps={TODAS} />);
    fireEvent.click(await screen.findByRole("button", { name: "Analisar com IA o processo 07000011520268070001" }));
    const d = await screen.findByRole("region", { name: "Detalhe da análise" });
    expect(await within(d).findByText(/Análise reaproveitada/)).toBeTruthy();
    expect(within(d).queryByText(/consumiu/)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Gerar nova análise mesmo assim" }));
    await vi.waitFor(() => expect(posts[1]).toMatchObject({ novaAnalise: true }));
  });

  it("cota esgotada: mensagem clara e nenhuma análise aberta", async () => {
    resposta = { status: 429, body: { code: "COTA_DIARIA_ESGOTADA" } };
    render(<DecisionWorkspace caps={TODAS} />);
    fireEvent.click(await screen.findByRole("button", { name: "Analisar com IA o processo 07000011520268070001" }));
    expect(await screen.findByText(/cota diária de análises com IA do escritório acabou/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Detalhe da análise" })).toBeNull();
  });

  it("processo vindo da página principal aparece primeiro e destacado", async () => {
    render(<DecisionWorkspace caps={TODAS} destaque="07000099520268070001" />);
    const lista = await screen.findByRole("region", { name: "Seus processos" });
    const linhas = await within(lista).findAllByRole("listitem");
    expect(linhas[0]!.getAttribute("aria-label")).toBe("Processo 07000099520268070001");
    expect(linhas[0]!.getAttribute("aria-current")).toBe("true");
    expect(linhas[1]!.textContent).toContain("Urgente");
    fireEvent.click(within(linhas[1]!).getByRole("button"));
    expect(screen.getByRole("region", { name: "Processo selecionado" }).textContent).toContain("Prioridade urgente: Prazo vence em 2 dia(s)");
  });
});

describe("página principal: prioridades do escritório", () => {
  it("mostra os processos mais urgentes com prazo do motor, o que fazer (IA) e o link para a análise", async () => {
    render(<PrioridadesDoEscritorio />);
    const painel = await screen.findByRole("region", { name: "Prioridades do escritório" });
    const itens = within(within(painel).getByRole("list", { name: "Processos por prioridade" })).getAllByRole("listitem");
    // O processo BAIXA e sem sugestão da IA não entra no painel.
    expect(itens).toHaveLength(1);
    expect(itens[0]!.getAttribute("aria-label")).toBe("Processo 07000011520268070001, prioridade urgente");
    expect(itens[0]!.textContent).toContain("Próximo prazo: 15/12/2026 (sugerido pelo motor, a confirmar)");
    expect(itens[0]!.textContent).toContain("O que fazer (sugestão da IA): Elaborar quesitos da perícia");
    expect(within(itens[0]!).getByRole("link", { name: "Analisar com IA" }).getAttribute("href")).toBe("/decisao?processo=07000011520268070001");
  });

  it("indicadores: contagens determinísticas da carteira (sem IA), em cards", async () => {
    function Probe() {
      return <IndicadoresDoEscritorio publicacoes7d={3} carteira={useCarteira()} />;
    }
    render(<Probe />);
    const lista = await screen.findByRole("list", { name: "Indicadores do escritório" });
    await vi.waitFor(() => expect(within(lista).getByText("Urgentes").parentElement!.textContent).toBe("1Urgentes"));
    expect(within(lista).getByText("Publicações (7 dias)").parentElement!.textContent).toBe("3Publicações (7 dias)");
    expect(within(lista).getByRole("link", { name: /Prazos a conferir/ }).getAttribute("href")).toBe("/prazos");
  });

  it("sem acesso à análise com IA, o painel não aparece", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code: "AI_ANALYSIS_DISABLED" }), { status: 403 })));
    const { container } = render(<PrioridadesDoEscritorio />);
    await vi.waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe("");
  });
});
