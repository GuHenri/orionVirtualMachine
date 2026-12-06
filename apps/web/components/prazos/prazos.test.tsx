import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrazosView } from "./PrazosView";
import type { PrazoView, SimulacaoResultado } from "./types";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Fixtures sintéticas; nenhum dado real (número fictício de zeros).
const prazo = (over: Partial<PrazoView> = {}): PrazoView => ({
  id: "11111111-1111-4111-8111-111111111111",
  publicacaoRef: "ref-1",
  processo: { mascara: "•••••••-••.0000.0.00.0001" },
  regra: "R1",
  origem: "EXTRACTED",
  status: "SUGGESTED",
  disponibilizacao: "2026-03-02",
  motivosDeRevisao: [],
  calculo: { validacao: "SUGGESTED", vencimentoSugerido: "2026-03-24", versaoCalculo: "prazos-engine@1.0.0", versaoCalendario: "abc", definitivo: false },
  decisao: null,
  natureza: "SUGGESTION_NOT_REVIEWED",
  tipoDeAto: "CERTIDAO",
  destinatario: { classe: "PROBABLE", aviso: "CONFIRMED significa apenas evidências consistentes de destinatário; não comprova habilitação nem confirma o prazo." },
  possuiAvisoInformativo: false,
  exigeRevisao: false,
  motivoDaRevisao: null,
  alerta: { level: "ATE_3_DIAS", daysUntilDue: 3, flags: [] },
  ...over,
});

const resultado = (over: Partial<SimulacaoResultado> = {}): SimulacaoResultado => ({
  isFinal: false,
  validationStatus: "SUGGESTED",
  calcVersion: "prazos-engine@1.0.0",
  calendarVersion: "abcdef1234567890",
  availabilityDate: "2026-03-02",
  publicationDate: "2026-03-03",
  deadlineStartDate: "2026-03-04",
  quantity: 15,
  unit: "DIAS_UTEIS",
  countedDays: [],
  excludedDays: [{ date: "2026-03-07", reasons: ["FIM_DE_SEMANA"] }],
  suggestedDueDate: "2026-03-24",
  protractedFrom: null,
  alternatives: [],
  reasons: [],
  warnings: [],
  legalBasis: [{ norm: "CPC", article: "art. 219", url: "https://example.test", note: "dias úteis" }],
  gap: null,
  ...over,
});

function stub(routes: Record<string, { status?: number; body: unknown }>) {
  const fn = vi.fn(async (url: string) => {
    const key = Object.keys(routes).find((k) => String(url).startsWith(k));
    const r = key ? routes[key]! : { status: 404, body: { code: "NOT_FOUND" } };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("PrazosView", () => {
  it("sem cálculo do sistema (validação nula, ex.: registro manual): a coluna diz isso em vez de ficar em branco", async () => {
    const p = prazo({ origem: "HUMAN_MANUAL", calculo: { ...prazo().calculo, validacao: null, vencimentoSugerido: null } });
    stub({ "/api/bff/prazos": { body: { itens: [p], pagina: 1, limite: 50 } } });
    render(<PrazosView />);
    expect(await screen.findByText("Sem cálculo do sistema")).toBeTruthy();
  });

  it("sem representation:manage (OAB autodeclarada) a aba de vínculos não aparece; com a capability, aparece", async () => {
    stub({ "/api/bff/prazos": { body: { itens: [], pagina: 1, limite: 50 } } });
    const { unmount } = render(<PrazosView canManageLinks={false} />);
    expect(await screen.findByRole("tab", { name: "Prazos sugeridos" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Vínculos" })).toBeNull();
    unmount();
    render(<PrazosView canManageLinks />);
    expect(await screen.findByRole("tab", { name: "Vínculos" })).toBeTruthy();
  });

  it("lista sugestões com aviso de que não são prazo fatal e com o processo mascarado", async () => {
    stub({ "/api/bff/prazos": { body: { itens: [prazo()], pagina: 1, limite: 50 } } });
    render(<PrazosView />);
    expect(await screen.findByText("24/03/2026")).toBeTruthy();
    expect(screen.getByText(/sugestão para conferência do advogado/i)).toBeTruthy();
    expect(screen.getByText("Sugestão não revisada")).toBeTruthy();
    expect(screen.getAllByText(/•••••••-••.0000.0.00.0001/).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/d{20}/);
    expect(screen.queryByText(/prazo fatal definitivo/i)).toBeNull();
  });


  it("mostra a classe do destinatário na lista e nunca afirma habilitação; o aviso recursal só aparece no detalhe, como informativo", async () => {
    const p = prazo({ calculo: { ...prazo().calculo, vencimentoSugerido: null, validacao: "SUGGESTED" }, status: "PENDING_REVIEW", natureza: "NONE", possuiAvisoInformativo: true, destinatario: { classe: "UNIDENTIFIED", aviso: "x" } });
    const detalhe = {
      prazo: { ...p, calculoCompleto: null, avisosInformativos: [{ ruleId: "REC_APELACAO", title: "Apelação contra sentença", informative: true, conditioned: true, quantity: 15, missingFacts: ["SUCUMBENCIA_DA_PARTE"], note: "n", potentialWindow: { informative: true, dueDate: "2026-11-18", validationStatus: "SUGGESTED" } }] },
      revisoes: [],
    };
    stub({ "/api/bff/prazos/11111111": { body: detalhe }, "/api/bff/prazos": { body: { itens: [p], pagina: 1, limite: 50 } } });
    render(<PrazosView />);
    expect(await screen.findByText("Destinatário não identificado")).toBeTruthy();
    expect(screen.getByText("Aviso informativo no detalhe")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Lista de prazos" })).queryByText(/18\/11\/2026/)).toBeNull(); // a janela potencial NÃO aparece na lista
    fireEvent.click(screen.getByRole("button", { name: /Ver cálculo do prazo/ }));
    const detail = await screen.findByRole("region", { name: "Detalhe do prazo" });
    const aviso = await within(detail).findByRole("region", { name: "Aviso informativo" });
    expect(within(aviso).getByText(/não é prazo/)).toBeTruthy();
    expect(aviso.textContent).toMatch(/18\/11\/2026, informativa e condicionada: não representa prazo confirmado/);
    expect(aviso.textContent).toMatch(/parte representada foi vencida \(sucumbência\)/);
    expect(aviso.textContent).not.toMatch(/SUCUMBENCIA_DA_PARTE|_/); // nenhum código técnico na tela
    expect(document.body.textContent).not.toMatch(/habilitad[oa] nos autos confirmad/i);
  });

  it("prazo condicionado (caso G): a tela diferencia a condição (cálculo apresentado) do marco (intimação posterior) e diz que a contagem não começou", async () => {
    const p = prazo({ status: "PENDING_REVIEW", natureza: "NONE" });
    const expectativa = { condicao: { tipo: "CALCULO_APRESENTADO", estado: "NOT_VERIFIED" }, marco: { esperado: "INTIMACAO_SUBSEQUENTE", estado: "WAITING_EVENT" }, aviso: "A condição (ex.: cálculo apresentado ou juntado) NÃO inicia a contagem. O prazo só conta do marco esperado." };
    stub({ "/api/bff/prazos/11111111": { body: { prazo: { ...p, calculoCompleto: null, avisosInformativos: [] }, revisoes: [], expectativa } }, "/api/bff/prazos": { body: { itens: [p], pagina: 1, limite: 50 } } });
    render(<PrazosView />);
    fireEvent.click(await screen.findByRole("button", { name: /Ver cálculo do prazo/ }));
    const sec = await screen.findByRole("region", { name: "Prazo condicionado" });
    expect(sec.textContent).toMatch(/ainda não começou/);
    expect(sec.textContent).toMatch(/Condição: apresentação do cálculo \(ainda não comprovada\)/);
    expect(sec.textContent).toMatch(/Marco que inicia a contagem: intimação posterior \(uma nova publicação\) \(aguardando o evento\)/);
    expect(sec.textContent).not.toMatch(/CALCULO_APRESENTADO|NOT_VERIFIED|INTIMACAO_SUBSEQUENTE|WAITING_EVENT/);
    expect(sec.textContent).toMatch(/NÃO inicia a contagem/);
  });

  it("aviso sem janela (ementa/acórdão) explica que não há data", async () => {
    const p = prazo({ status: "PENDING_REVIEW", natureza: "NONE", possuiAvisoInformativo: true });
    const detalhe = { prazo: { ...p, calculoCompleto: null, avisosInformativos: [{ ruleId: "REC_EMBARGOS_DECLARACAO_ACORDAO", title: "Embargos de declaração contra acórdão", informative: true, conditioned: true, quantity: 5, missingFacts: ["EQUIVALENCIA"], note: "n" }] }, revisoes: [] };
    stub({ "/api/bff/prazos/11111111": { body: detalhe }, "/api/bff/prazos": { body: { itens: [p], pagina: 1, limite: 50 } } });
    render(<PrazosView />);
    fireEvent.click(await screen.findByRole("button", { name: /Ver cálculo do prazo/ }));
    expect((await screen.findByText(/Sem data: faltam fatos que o DJEN não fornece/)).textContent).toBeTruthy();
  });

  it("abre o primeiro prazo no painel; o motivo de sigilo sai da tela e o de segredo confirmado permanece", async () => {
    const p = prazo({ status: "PENDING_REVIEW", motivosDeRevisao: ["SIGILO_NAO_VERIFICADO", "SEGREDO_DE_JUSTICA_RF09"], motivoDaRevisao: "SIGILO_NAO_VERIFICADO" });
    stub({ "/api/bff/prazos/11111111": { body: { prazo: { ...p, calculoCompleto: null }, revisoes: [] } }, "/api/bff/prazos": { body: { itens: [p], pagina: 1, limite: 50 } } });
    render(<PrazosView />);
    const detail = await screen.findByRole("region", { name: "Detalhe do prazo" });
    expect(await within(detail).findByText("Vence em 3 dias")).toBeTruthy();
    expect(detail.textContent).toContain("Processo em segredo de justiça");
    expect(document.body.textContent).not.toMatch(/sigilo do processo|SIGILO_NAO_VERIFICADO/i);
  });

  it("estado vazio explica que a ingestão não está conectada", async () => {
    stub({ "/api/bff/prazos": { body: { itens: [], pagina: 1, limite: 50 } } });
    render(<PrazosView />);
    expect(await screen.findByText(/sugestões aparecem aqui quando a busca automática/i)).toBeTruthy();
  });

  it("módulo desligado (DEADLINES_DISABLED) vira estado claro, sem tratar como erro genérico", async () => {
    stub({ "/api/bff/prazos": { status: 403, body: { code: "DEADLINES_DISABLED", message: "x" } } });
    render(<PrazosView />);
    expect(await screen.findByText(/Módulo de prazos desligado/i)).toBeTruthy();
  });

  it("sessão ausente (401) e API indisponível mostram erro com código", async () => {
    stub({ "/api/bff/prazos": { status: 401, body: { code: "UNAUTHENTICATED" } } });
    render(<PrazosView />);
    expect(await screen.findByText(/Sessão ausente ou expirada/i)).toBeTruthy();
    cleanup();
    stub({ "/api/bff/prazos": { status: 502, body: { code: "API_UNREACHABLE" } } });
    render(<PrazosView />);
    expect(await screen.findByText(/API do Orion indisponível/i)).toBeTruthy();
  });

  it("detalhe mostra dois cenários quando há dúvida no calendário", async () => {
    const calc = resultado({
      validationStatus: "REQUIRES_REVIEW",
      alternatives: [
        { scenario: "UNVERIFIED_DAYS_OPEN", dueDate: "2026-04-22", deadlineStartDate: "2026-04-01" },
        { scenario: "UNVERIFIED_DAYS_CLOSED", dueDate: "2026-04-23", deadlineStartDate: "2026-04-01" },
      ],
    });
    const p = prazo({ calculo: { ...prazo().calculo, validacao: "REQUIRES_REVIEW" } });
    stub({
      "/api/bff/prazos/11111111": { body: { prazo: { ...p, calculoCompleto: calc }, revisoes: [] } },
      "/api/bff/prazos": { body: { itens: [p], pagina: 1, limite: 50 } },
    });
    render(<PrazosView />);
    fireEvent.click(await screen.findByRole("button", { name: /Ver cálculo do prazo/ }));
    const detail = await screen.findByRole("region", { name: "Detalhe do prazo" });
    expect(await within(detail).findByText(/dois cenários possíveis/i)).toBeTruthy();
    expect(within(detail).getByText(/vencimento 22\/04\/2026/)).toBeTruthy();
    expect(within(detail).getByText(/vencimento 23\/04\/2026/)).toBeTruthy();
  });

  it("calendário sem cobertura aparece como lacuna explícita", async () => {
    stub({ "/api/bff/prazos/calendario": { body: { tribunal: "TJDFT", version: "v", ano: 2030, coberto: false, years: [], eventos: [] } } });
    render(<PrazosView />);
    fireEvent.click(screen.getByRole("tab", { name: "Calendário forense" }));
    expect(await screen.findByText(/Sem calendário validado/i)).toBeTruthy();
  });

  it("calendário provisório (sem portaria oficial) é sinalizado: datas só de lei e prazos exigem conferência", async () => {
    stub({ "/api/bff/prazos/calendario": { body: { tribunal: "TJDFT", version: "v", ano: 2027, coberto: true, provisorio: true, years: [], eventos: [] } } });
    render(<PrazosView />);
    fireEvent.click(screen.getByRole("tab", { name: "Calendário forense" }));
    expect((await screen.findByText(/PROVISÓRIO/)).textContent).toMatch(/portaria oficial do TJDFT ainda não foi publicada/);
    expect(screen.queryByText(/Sem calendário validado/i)).toBeNull();
  });

  it("simulador envia só dados informados, com CSRF, e exibe a sugestão sem chamar fontes externas", async () => {
    document.cookie = "jcsrf=tok123";
    const fn = stub({ "/api/bff/prazos/simulacao": { body: { simulacao: true, resultado: resultado() } } });
    render(<PrazosView />);
    fireEvent.click(screen.getByRole("tab", { name: "Simulador" }));
    fireEvent.change(screen.getByLabelText(/Disponibilização no Diário/), { target: { value: "2026-03-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Calcular sugestão" }));
    expect(await screen.findByText(/nunca prazo definitivo/i)).toBeTruthy();
    const call = fn.mock.calls.find((c) => String(c[0]).includes("simulacao"))! as unknown as [string, RequestInit];
    expect(call[1].method).toBe("POST");
    expect((call[1].headers as Record<string, string>)["x-csrf-token"]).toBe("tok123");
    expect(JSON.parse(String(call[1].body))).toEqual({ availabilityDate: "2026-03-02", quantity: 15, unit: "DIAS_UTEIS", channel: "DIARIO_ELETRONICO", regime: "CIVEL" });
    expect(fn.mock.calls.every((c) => String(c[0]).startsWith("/api/bff/prazos"))).toBe(true);
  });

  it("simulador: erro de validação da API é mostrado", async () => {
    stub({ "/api/bff/prazos/simulacao": { status: 400, body: { code: "VALIDATION_ERROR", message: "quantity: inválido" } } });
    render(<PrazosView />);
    fireEvent.click(screen.getByRole("tab", { name: "Simulador" }));
    fireEvent.change(screen.getByLabelText(/Disponibilização no Diário/), { target: { value: "2026-03-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Calcular sugestão" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/quantity: inválido/));
  });
});
