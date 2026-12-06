import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AnalysisResult } from "@juridico-ia/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DecisionWorkspace, lerMovimentacoes, type Capacidades } from "./DecisionWorkspace";
import type { AnaliseView } from "./types";

// Decision Support em página única (Fatia 1). Dados 100% sintéticos.
const ID = "33333333-3333-4333-8333-333333333333";
const TODAS: Capacidades = { gerar: true, revisar: true, aprovar: true };
const djen = [{ source: "djen" as const, refId: "manual-1" }];
const mov = [{ source: "datajud" as const, refId: "mov-1", date: "2026-04-22" }];

const resultado = (over: Partial<AnalysisResult> = {}): AnalysisResult => ({
  format: "decision-support-v1",
  status: "REVIEW_REQUIRED",
  representedPole: "PASSIVO",
  processSummary: {
    overview: "Ação indenizatória em fase de prova pericial.",
    stage: { value: "INSTRUCAO", rationale: "Saneamento com perícia deferida.", citations: djen },
    currentSituation: "Aguarda quesitos das partes.",
    keyEvents: [{ date: "2026-04-22", description: "Contestação juntada", citations: mov }],
    citations: djen,
  },
  assistedSuggestions: {
    nextActions: [
      { priority: "MEDIA", description: "Comunicar o cliente", rationale: "Adiantamento de honorários.", citations: djen },
      { priority: "URGENTE", description: "Elaborar quesitos", rationale: "Prazo curto aberto.", citations: djen },
    ],
    obligations: [
      { type: "MANIFESTAR", description: "Apresentar quesitos", addresseePole: "TODAS_AS_PARTES", applicability: "NOT_VERIFIED", deadline: { quantity: 15, unit: "DIAS", dayKind: "UTEIS", status: "VERIFICATION_REQUIRED" }, citations: djen },
      { type: "OUTRO", description: "Juntar laudo", addresseePole: "ATIVO", applicability: "NOT_VERIFIED", deadline: null, citations: djen },
    ],
    risks: [{ level: "ALTO", description: "Preclusão dos quesitos", citations: djen }],
    triage: { status: "NOVO", priority: "ALTA", impact: "MEDIO", confidence: 0.8, rationale: "Prazo em curso.", citations: djen },
  },
  sections: { processSummary: { status: "OK", issues: [] }, assistedSuggestions: { status: "OK", issues: [] } },
  warnings: ["Sem movimentações após o saneamento."],
  reviewReasons: ["REVISAO_HUMANA_OBRIGATORIA"],
  ...over,
});

const analise = (r: AnalysisResult = resultado()): AnaliseView => ({
  id: ID,
  numeroProcesso: "00000000000000000077",
  status: "REVIEW_REQUIRED",
  confidencialidade: "PUBLIC",
  origem: "IA",
  exigeRevisaoHumana: true,
  resultado: r,
  prazosProvisorios: [{ candidateIndex: 0, status: "REQUIRES_REVIEW", reasons: ["ALVO_DO_PRAZO_NAO_VERIFICADO"], calculation: { suggestedDueDate: "2026-12-16", validationStatus: "REQUIRES_REVIEW" }, provisional: true, requiresHumanConfirmation: true }],
  rastreabilidade: { inputSha256: "b".repeat(64), modeloId: "gemini-3.5-flash-lite", versaoDoPrompt: "analise-processual-v4" },
  decisao: null,
  criadoPor: "u1",
  criadoEm: "2026-11-30T10:00:00Z",
  atualizadoEm: "2026-11-30T10:00:00Z",
});

let posts: unknown[];
let atual: AnaliseView;

function server() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url.split("?")[0]!}`;
      if (key === "GET /api/bff/analises") return new Response(JSON.stringify({ itens: [], pagina: 1, limite: 50 }), { status: 200 });
      if (key === "POST /api/bff/analises") {
        posts.push(JSON.parse(String(init!.body)));
        return new Response(JSON.stringify({ analise: atual, consumo: { promptTokens: 1678, outputTokens: 1620, thinkingTokens: null, totalTokens: 3298 } }), { status: 201 });
      }
      if (key === `GET /api/bff/analises/${ID}`) return new Response(JSON.stringify({ analise: atual, trilha: [] }), { status: 200 });
      return new Response(JSON.stringify({ code: "NOT_FOUND" }), { status: 404 });
    }),
  );
}

beforeEach(() => {
  posts = [];
  atual = analise();
  document.cookie = "jcsrf=tok-sintetico";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function preencher() {
  fireEvent.change(screen.getByLabelText("Número do processo"), { target: { value: "0000000-00.0000.0.00.0077" } });
  fireEvent.change(screen.getByLabelText(/Data de disponibilização/), { target: { value: "2026-11-23" } });
  fireEvent.change(screen.getByLabelText("Teor da publicação"), { target: { value: "TEOR SINTETICO" } });
}

async function gerar() {
  server();
  render(<DecisionWorkspace caps={TODAS} analiseManual />);
  preencher();
  fireEvent.click(screen.getByRole("button", { name: "Gerar análise" }));
  return screen.findByRole("region", { name: "Detalhe da análise" });
}

describe("Decision Support: formulário", () => {
  it("envia polo, contexto e movimentações (uma por linha) junto com a publicação", async () => {
    server();
    render(<DecisionWorkspace caps={TODAS} analiseManual />);
    preencher();
    fireEvent.change(screen.getByLabelText("Polo que o escritório representa"), { target: { value: "PASSIVO" } });
    fireEvent.change(screen.getByLabelText(/Classe processual/), { target: { value: "Procedimento Comum Cível" } });
    fireEvent.change(screen.getByLabelText(/Assuntos/), { target: { value: "Dano Material; Lucros Cessantes" } });
    fireEvent.change(screen.getByLabelText(/Movimentações/), { target: { value: "2026-03-02 Distribuído por sorteio\n\n2026-04-22 Juntada de contestação" } });
    fireEvent.click(screen.getByRole("button", { name: "Gerar análise" }));
    await screen.findByRole("region", { name: "Detalhe da análise" });
    expect(posts[0]).toMatchObject({
      representedPole: "PASSIVO",
      processContext: { classe: "Procedimento Comum Cível", assuntos: ["Dano Material", "Lucros Cessantes"] },
      movements: [
        { refId: "mov-1", date: "2026-03-02", description: "Distribuído por sorteio" },
        { refId: "mov-2", date: "2026-04-22", description: "Juntada de contestação" },
      ],
    });
  });

  it("sem polo e sem contexto, esses campos não são enviados", async () => {
    await gerar();
    expect(posts[0]).not.toHaveProperty("representedPole");
    expect(posts[0]).not.toHaveProperty("processContext");
  });

  it("movimentação fora do formato bloqueia o envio e aponta a linha", () => {
    server();
    render(<DecisionWorkspace caps={TODAS} analiseManual />);
    preencher();
    fireEvent.change(screen.getByLabelText(/Movimentações/), { target: { value: "2026-03-02 Distribuído\nontem houve audiência" } });
    expect(screen.getByRole("alert").textContent).toContain("linhas 2");
    expect((screen.getByRole("button", { name: "Gerar análise" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("lerMovimentacoes ignora linhas vazias e numera as válidas", () => {
    expect(lerMovimentacoes("\n2026-01-02 A\n  \n2026-01-03   B  ")).toEqual({
      itens: [
        { refId: "mov-1", date: "2026-01-02", description: "A" },
        { refId: "mov-2", date: "2026-01-03", description: "B" },
      ],
      invalidas: [],
    });
  });
});

describe("Decision Support: página única", () => {
  it("mostra primeiro o que está acontecendo e depois o que fazer, sem abas", async () => {
    const d = await gerar();
    const resumo = await within(d).findByRole("region", { name: "Resumo processual" });
    const sugestoes = within(d).getByRole("region", { name: "Sugestões assistidas" });
    expect(resumo.compareDocumentPosition(sugestoes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(d).queryByRole("tab")).toBeNull();
    expect(within(resumo).getByText(/Instrução \(provas, perícia ou audiência\)/)).toBeTruthy();
    expect(within(resumo).getByText(/Aguarda quesitos das partes/)).toBeTruthy();
    expect(within(resumo).getByText(/Contestação juntada/)).toBeTruthy();
    expect(within(resumo).getByText(/Sem movimentações após o saneamento/)).toBeTruthy();
  });

  it("próximas ações por prioridade; prazo dentro da obrigação, com data só do motor; indício de polo sem confirmar", async () => {
    const d = await gerar();
    const acoes = within(await within(d).findByLabelText("Próximas ações")).getAllByRole("listitem");
    expect(acoes.map((li) => li.textContent)).toEqual([expect.stringContaining("Elaborar quesitos"), expect.stringContaining("Comunicar o cliente")]);
    const obrigacoes = within(within(d).getByLabelText("Obrigações e prazos")).getAllByRole("listitem");
    expect(obrigacoes[0]!.textContent).toContain("15 dias úteis · vencimento provisório 16/12/2026 (motor de prazos)");
    expect(obrigacoes[0]!.textContent).toContain("alcança a parte que o escritório representa (indício; confirmar)");
    expect(obrigacoes[1]!.textContent).toContain("dirigida a outra parte");
    expect(obrigacoes[1]!.textContent).not.toContain("Prazo mencionado");
    expect(within(d).getByText(/representa o polo passivo/)).toBeTruthy();
  });

  it("mostra o consumo de tokens desta geração", async () => {
    const d = await gerar();
    expect((await within(d).findByText(/consumiu 3298 tokens/)).textContent).toContain("entrada 1678, saída 1620");
  });

  it("seção reprovada aparece como descartada; a outra continua visível", async () => {
    atual = analise(resultado({ assistedSuggestions: null, sections: { processSummary: { status: "OK", issues: [] }, assistedSuggestions: { status: "INCOMPLETE", issues: ["CITACAO_INEXISTENTE"] } } }));
    const d = await gerar();
    const sugestoes = await within(d).findByRole("region", { name: "Sugestões assistidas" });
    expect(sugestoes.textContent).toContain("não passou na validação e foi descartado (CITACAO_INEXISTENTE)");
    expect(within(d).getByText(/Ação indenizatória/)).toBeTruthy();
  });

  it("sem polo representado, avisa que as sugestões não consideram a parte representada", async () => {
    atual = analise(resultado({ representedPole: null }));
    const d = await gerar();
    expect(await within(d).findByText(/Polo representado não informado/)).toBeTruthy();
    expect(within(d).queryByText(/indício; confirmar/)).toBeNull();
  });
});
