import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DecisionWorkspace, type Capacidades } from "./DecisionWorkspace";
import type { AnaliseView } from "./types";

// Decision Workspace (#49). Dados 100% sintéticos: o teor colado nunca pode reaparecer na tela depois do envio.
const ID = "22222222-2222-4222-8222-222222222222";
const TEOR = "TEOR_SINTETICO_NAO_REEXIBIR Intime-se a parte autora para manifestação em 15 dias.";
const TODAS: Capacidades = { gerar: true, revisar: true, aprovar: true };

const analise = (over: Partial<AnaliseView> = {}): AnaliseView => ({
  id: ID,
  numeroProcesso: "00000000000000000042",
  status: "REVIEW_REQUIRED",
  confidencialidade: "PUBLIC",
  origem: "IA",
  exigeRevisaoHumana: true,
  resultado: {
    status: "REVIEW_REQUIRED",
    summary: "Intimação para manifestação sobre a contestação.",
    commands: [{ type: "MANIFESTAR", description: "Manifestar-se sobre a contestação", addressee: "Parte autora", applicability: "NOT_VERIFIED", citations: [{ source: "djen", refId: "manual-1" }] }],
    deadlineCandidates: [{ quantity: 15, unit: "DIAS", dayKind: "UTEIS", context: "prazo para manifestação", status: "SUGGESTED", citations: [{ source: "djen", refId: "manual-1" }] }],
    triageSuggestion: null,
    citations: [],
    warnings: [],
    reviewReasons: [],
  },
  prazosProvisorios: [{ candidateIndex: 0, status: "SUGGESTED", reasons: [], calculation: { suggestedDueDate: "2026-11-24", validationStatus: "SUGGESTED" }, provisional: true, requiresHumanConfirmation: true }],
  rastreabilidade: { inputSha256: "a".repeat(64), modeloId: "fake", versaoDoPrompt: "v1" },
  decisao: null,
  criadoPor: "u1",
  criadoEm: "2026-11-03T10:00:00Z",
  atualizadoEm: "2026-11-03T10:00:00Z",
  ...over,
});

type Call = { method: string; url: string; body: unknown; headers: Record<string, string> };
let calls: Call[];
let lista: AnaliseView[];

function server(overrides: Record<string, { status: number; body: unknown }> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: (init?.headers ?? {}) as Record<string, string> });
      const key = `${method} ${url.split("?")[0]!}`;
      if (overrides[key]) return new Response(JSON.stringify(overrides[key]!.body), { status: overrides[key]!.status });
      if (key === "GET /api/bff/analises") return new Response(JSON.stringify({ itens: lista, pagina: 1, limite: 50 }), { status: 200 });
      if (key === "POST /api/bff/analises") {
        lista = [analise()];
        return new Response(JSON.stringify({ analise: analise() }), { status: 201 });
      }
      if (key === `GET /api/bff/analises/${ID}`) return new Response(JSON.stringify({ analise: lista[0] ?? analise(), trilha: [] }), { status: 200 });
      if (key === `POST /api/bff/analises/${ID}/aprovar`) {
        lista = [analise({ status: "APPROVED" })];
        return new Response(JSON.stringify({ analise: lista[0] }), { status: 200 });
      }
      return new Response(JSON.stringify({ code: "NOT_FOUND" }), { status: 404 });
    }),
  );
}

beforeEach(() => {
  calls = [];
  lista = [];
  document.cookie = "jcsrf=tok-sintetico";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function preencher(numero = "0000000-00.0000.0.00.0042") {
  fireEvent.change(screen.getByLabelText("Número do processo"), { target: { value: numero } });
  fireEvent.change(screen.getByLabelText(/Data de disponibilização/), { target: { value: "2026-11-03" } });
  fireEvent.change(screen.getByLabelText("Teor da publicação"), { target: { value: TEOR } });
}
const postGerar = () => calls.find((c) => c.method === "POST" && c.url === "/api/bff/analises")!;

describe("DecisionWorkspace", () => {
  it("gera a análise: só dígitos no número, sigilo nunca alegado como público, CSRF + idempotência; o teor some da tela", async () => {
    server();
    render(<DecisionWorkspace caps={TODAS} analiseManual />);
    preencher();
    fireEvent.click(screen.getByRole("button", { name: "Gerar análise" }));
    const detalhe = await screen.findByRole("region", { name: "Detalhe da análise" });
    const p = postGerar();
    expect(p.body).toMatchObject({ processNumber: "00000000000000000042", confidentiality: "UNKNOWN", coverage: { djen: "ok" } });
    expect((p.body as { publications: { text: string; availabilityDate: string }[] }).publications[0]).toMatchObject({ text: TEOR, availabilityDate: "2026-11-03" });
    expect([p.headers["x-csrf-token"], Boolean(p.headers["idempotency-key"])]).toEqual(["tok-sintetico", true]);
    expect((screen.getByLabelText("Teor da publicação") as HTMLTextAreaElement).value).toBe("");
    expect(document.body.textContent).not.toContain("TEOR_SINTETICO_NAO_REEXIBIR");
    expect(await within(detalhe).findByText(/vencimento provisório 24\/11\/2026/)).toBeTruthy();
    expect(within(detalhe).getByText(/a IA não calcula datas nem confirma prazo/)).toBeTruthy();
  });

  it("marcar segredo de justiça envia RESTRICTED; o bloqueio volta como mensagem RF09 e nada é aberto", async () => {
    server({ "POST /api/bff/analises": { status: 403, body: { code: "SEGREDO_DE_JUSTICA_BLOQUEADO" } } });
    render(<DecisionWorkspace caps={TODAS} analiseManual />);
    preencher();
    fireEvent.click(screen.getByLabelText("Processo em segredo de justiça"));
    fireEvent.click(screen.getByRole("button", { name: "Gerar análise" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Requer habilitação nos autos");
    expect(postGerar().body).toMatchObject({ confidentiality: "RESTRICTED" });
    expect(screen.queryByRole("region", { name: "Detalhe da análise" })).toBeNull();
  });

  it("sigilo não verificado (ADR 016) orienta a consultar o processo no DataJud e mantém o formulário preenchido", async () => {
    server({ "POST /api/bff/analises": { status: 403, body: { code: "SIGILO_NAO_VERIFICADO" } } });
    render(<DecisionWorkspace caps={TODAS} analiseManual />);
    preencher();
    fireEvent.click(screen.getByRole("button", { name: "Gerar análise" }));
    expect((await screen.findByRole("alert")).textContent).toContain("ainda não foi verificado no DataJud");
    expect((screen.getByLabelText("Teor da publicação") as HTMLTextAreaElement).value).toBe(TEOR);
  });

  it("aprovar é decisão humana: envia a justificativa e atualiza o estado; rejeitar exige 10+ caracteres", async () => {
    lista = [analise()];
    server();
    render(<DecisionWorkspace caps={TODAS} analiseManual />);
    fireEvent.click(await screen.findByRole("button", { name: /Abrir análise do processo/ }));
    const rejeitar = (await screen.findByRole("button", { name: "Rejeitar análise" })) as HTMLButtonElement;
    expect(rejeitar.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Justificativa/), { target: { value: "Conferido com os autos." } });
    expect(rejeitar.disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Aprovar análise" }));
    await waitFor(() => expect(calls.some((c) => c.url === `/api/bff/analises/${ID}/aprovar`)).toBe(true));
    const aprovar = calls.find((c) => c.url === `/api/bff/analises/${ID}/aprovar`)!;
    expect(aprovar.body).toEqual({ justificativa: "Conferido com os autos." });
    expect(await screen.findByRole("button", { name: "Publicar análise" })).toBeTruthy();
  });

  it("sem ai:approve não aparecem aprovar/publicar; sem ai:generate a tela inteira é negada", async () => {
    lista = [analise()];
    server();
    const { unmount } = render(<DecisionWorkspace caps={{ gerar: true, revisar: true, aprovar: false }} analiseManual />);
    fireEvent.click(await screen.findByRole("button", { name: /Abrir análise do processo/ }));
    await screen.findByRole("button", { name: "Rejeitar análise" });
    expect(screen.queryByRole("button", { name: "Aprovar análise" })).toBeNull();
    unmount();
    const antes = calls.length;
    render(<DecisionWorkspace caps={{ gerar: false, revisar: false, aprovar: false }} />);
    expect(screen.getByRole("alert").textContent).toContain("não tem acesso");
    expect(calls.length).toBe(antes);
  });
});
