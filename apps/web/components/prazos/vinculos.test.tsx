import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrazosView } from "./PrazosView";
import { VinculosView } from "./VinculosView";

// Dados 100% sintéticos. A OAB e o número do processo digitados nunca podem aparecer na tela depois do envio.
const OAB = "7654321";
const PROC = "00000000000000000042";
const ADV = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VIN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type Call = { method: string; url: string; body: unknown; csrf: string | null };
let calls: Call[];
let state: { advogados: unknown[]; vinculos: unknown[] };

const adv = (over: object = {}) => ({ id: ADV, uf: "DF", oabHint: "••321", status: "ACTIVE", origem: "HUMAN", criadoEm: "2026-11-18T10:00:00Z", ...over });
const vin = (over: object = {}) => ({ id: VIN, processo: { mascara: "•••••••-••.0000.0.00.0042" }, advogadoId: ADV, polo: "ATIVO", status: "ACTIVE", origem: "HUMAN", comprovaHabilitacao: false, declaradoEm: "2026-11-18T10:05:00Z", ...over });

/** Mini servidor em memória atrás do fetch: responde como o BFF, registra as chamadas e permite forçar erros por rota. */
function server(overrides: Record<string, { status: number; body: unknown }> = {}) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body, csrf: headers["x-csrf-token"] ?? null });
    const key = `${method} ${url}`;
    if (overrides[key]) return new Response(JSON.stringify(overrides[key]!.body), { status: overrides[key]!.status });
    if (key === "GET /api/bff/prazos/vinculos/advogados") return new Response(JSON.stringify({ itens: state.advogados }), { status: 200 });
    if (key === "GET /api/bff/prazos/vinculos/representacoes") return new Response(JSON.stringify({ itens: state.vinculos }), { status: 200 });
    if (key === "POST /api/bff/prazos/vinculos/advogados") { state.advogados = [adv()]; return new Response(JSON.stringify(adv()), { status: 201 }); }
    if (key === "POST /api/bff/prazos/vinculos/representacoes") { state.vinculos = [vin()]; return new Response(JSON.stringify(vin()), { status: 201 }); }
    if (key.endsWith("/corrigir")) { state.vinculos = [vin({ polo: "PASSIVO" })]; return new Response(JSON.stringify(vin({ polo: "PASSIVO" })), { status: 200 }); }
    if (key.endsWith("/reclassificar")) return new Response(JSON.stringify({ examinados: 3, alterados: 2, rebaixados: 1, semEvidencia: 1 }), { status: 200 });
    if (key.endsWith("/retirar")) { state.vinculos = [vin({ status: "WITHDRAWN" })]; return new Response(JSON.stringify(vin({ status: "WITHDRAWN" })), { status: 200 }); }
    if (key.endsWith("/desativar")) { state.advogados = [adv({ status: "INACTIVE" })]; return new Response(JSON.stringify(adv({ status: "INACTIVE" })), { status: 200 }); }
    return new Response(JSON.stringify({ code: "NOT_FOUND" }), { status: 404 });
  }));
}
const post = (suffix: string) => calls.find((c) => c.method === "POST" && c.url.endsWith(suffix));

beforeEach(() => {
  calls = [];
  state = { advogados: [], vinculos: [] };
  document.cookie = "jcsrf=tok-sintetico";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("estados de acesso (a validação real é do backend; a tela só esconde os controles)", () => {
  it.each([
    ["flag desligada", 403, "LINKS_DISABLED", /desligada neste ambiente/],
    ["sem a permissão", 403, "ACCESS_DENIED", /não tem a permissão de gestão de vínculos/],
    ["sessão expirada", 401, "UNAUTHENTICATED", /sessão expirou/],
    ["API indisponível", 502, "API_UNREACHABLE", /Não foi possível carregar a gestão de vínculos/],
  ])("%s: mensagem clara e NENHUM controle de cadastro", async (_n, status, code, msg) => {
    server({ "GET /api/bff/prazos/vinculos/advogados": { status, body: { code } } });
    render(<VinculosView />);
    expect((await screen.findByRole("note")).textContent).toMatch(msg);
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByLabelText(/Número da OAB/)).toBeNull();
  });
});

describe("vínculos: fluxos com dados sintéticos", () => {
  it("lista de advogados ok mas vínculos falham: mostra erro em vez de lista vazia silenciosa", async () => {
    state.advogados = [adv()];
    server({ "GET /api/bff/prazos/vinculos/representacoes": { status: 500, body: { code: "INTERNAL" } } });
    render(<VinculosView />);
    expect((await screen.findByRole("note")).textContent).toMatch(/Não foi possível carregar a gestão de vínculos/);
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("vínculo retirado continua oferecendo reclassificar destinatários (a classe guardada pode ter ficado defasada)", async () => {
    state.advogados = [adv()];
    state.vinculos = [vin({ status: "WITHDRAWN" })];
    server();
    render(<VinculosView />);
    expect(await screen.findByRole("button", { name: /Reclassificar destinatários/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Retirar vínculo/ })).toBeNull();
  });

  it("vazio: explica o que fazer e não oferece declarar polo sem advogado cadastrado", async () => {
    server();
    render(<VinculosView />);
    expect(await screen.findByText(/Nenhum advogado monitorado cadastrado/)).toBeTruthy();
    expect(screen.getByText(/Cadastre um advogado monitorado para poder declarar o polo/)).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Declarar polo representado" })).toBeNull();
    expect(screen.getByText(/não comprova habilitação nos autos/)).toBeTruthy();
    expect(screen.getByText(/Destinatário com evidências consistentes não é prazo confirmado/)).toBeTruthy();
  });

  it("cadastrar OAB: envia no corpo com CSRF, limpa os campos e mostra só a máscara (a OAB nunca volta à tela)", async () => {
    server();
    render(<VinculosView />);
    await screen.findByRole("form", { name: "Cadastrar advogado monitorado" });
    fireEvent.change(screen.getByLabelText("UF da OAB"), { target: { value: "df" } });
    fireEvent.change(screen.getByLabelText("Número da OAB"), { target: { value: OAB } });
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar advogado" }));
    await waitFor(() => expect(screen.getByText(/Advogado cadastrado \(OAB\/DF ••321\)/)).toBeTruthy());
    expect(post("/advogados")).toMatchObject({ body: { uf: "DF", numeroOab: OAB }, csrf: "tok-sintetico" });
    expect((screen.getByLabelText("Número da OAB") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("UF da OAB") as HTMLInputElement).value).toBe("");
    expect(document.body.textContent).not.toContain(OAB);
    expect(JSON.stringify(calls.filter((c) => c.method === "GET"))).not.toContain(OAB); // nunca em URL
  });

  it("declarar polo: só dígitos, número vai no corpo, é descartado e a tabela mostra apenas a máscara", async () => {
    state.advogados = [adv()];
    server();
    render(<VinculosView />);
    await screen.findByRole("form", { name: "Declarar polo representado" });
    fireEvent.change(screen.getByLabelText("Número do processo"), { target: { value: "0000000-00.2026.8.07.0042 x" } });
    expect((screen.getByLabelText("Número do processo") as HTMLInputElement).value).toBe("00000000020268070042"); // só dígitos: pontuação e letras são descartadas
    fireEvent.change(screen.getByLabelText("Número do processo"), { target: { value: PROC } });
    fireEvent.change(screen.getByLabelText("Advogado"), { target: { value: ADV } });
    fireEvent.change(screen.getByLabelText("Polo representado"), { target: { value: "ATIVO" } });
    fireEvent.click(screen.getByRole("button", { name: "Declarar polo" }));
    await waitFor(() => expect(screen.getByText(/Polo declarado para o processo •••••••-••\.0000\.0\.00\.0042/)).toBeTruthy());
    expect(post("/representacoes")).toMatchObject({ body: { numeroProcesso: PROC, advogadoId: ADV, polo: "ATIVO" }, csrf: "tok-sintetico" });
    expect((screen.getByLabelText("Número do processo") as HTMLInputElement).value).toBe("");
    expect(document.body.textContent).not.toMatch(/\d{20}/);
    const cells = screen.getAllByRole("cell").map((c) => c.textContent);
    expect(cells).toContain("Polo ativo");
    expect(cells).toContain("Ativo"); // situação do vínculo, em português
  });

  it("corrigir o polo: confirmação explicada, sugere reclassificar e a reclassificação informa que nada foi confirmado", async () => {
    state.advogados = [adv()];
    state.vinculos = [vin()];
    server();
    render(<VinculosView />);
    fireEvent.click(await screen.findByRole("button", { name: /Corrigir polo do processo/ }));
    const panel = await screen.findByRole("region", { name: "Confirmar operação" });
    expect(panel.textContent).toMatch(/substitui a declaração anterior/);
    fireEvent.change(within(panel).getByLabelText("Novo polo"), { target: { value: "PASSIVO" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(screen.getByText(/Vínculo corrigido para polo passivo/)).toBeTruthy());
    expect(post("/corrigir")).toMatchObject({ body: { polo: "PASSIVO" } });
    expect(screen.getByText(/continuam com a classificação antiga até a reclassificação/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reclassificar destinatários agora" }));
    await waitFor(() => expect(screen.getByText(/3 prazo\(s\) examinado\(s\), 2 reclassificado\(s\)/)).toBeTruthy());
    const txt = document.body.textContent ?? "";
    expect(txt).toMatch(/1 voltou\/voltaram para revisão/);
    expect(txt).toMatch(/1 sem evidência guardada/);
    expect(txt).toMatch(/Nenhum prazo foi confirmado, decidido ou promovido/);
    expect(post("/reclassificar")).toBeTruthy();
  });

  it("reclassificação direta pela linha do vínculo; retirar e desativar pedem confirmação e podem ser cancelados", async () => {
    state.advogados = [adv()];
    state.vinculos = [vin()];
    server();
    render(<VinculosView />);
    fireEvent.click(await screen.findByRole("button", { name: /Reclassificar destinatários do processo/ }));
    await waitFor(() => expect(screen.getByText(/Reclassificação concluída/)).toBeTruthy());
    // retirar: cancelar não envia nada
    fireEvent.click(screen.getByRole("button", { name: /Retirar vínculo do processo/ }));
    fireEvent.click(within(await screen.findByRole("region", { name: "Confirmar operação" })).getByRole("button", { name: "Cancelar" }));
    expect(post("/retirar")).toBeUndefined();
    // retirar: confirmar
    fireEvent.click(screen.getByRole("button", { name: /Retirar vínculo do processo/ }));
    const p1 = await screen.findByRole("region", { name: "Confirmar operação" });
    fireEvent.change(within(p1).getByLabelText("Motivo"), { target: { value: "REPRESENTACAO_ENCERRADA" } });
    fireEvent.click(within(p1).getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(screen.getByText(/Vínculo retirado\. O histórico foi preservado/)).toBeTruthy());
    expect(post("/retirar")).toMatchObject({ body: { motivo: "REPRESENTACAO_ENCERRADA" } });
    // desativar advogado
    fireEvent.click(screen.getByRole("button", { name: "Desativar" }));
    const p2 = await screen.findByRole("region", { name: "Confirmar operação" });
    expect(p2.textContent).toMatch(/será preciso cadastrá-lo novamente/);
    fireEvent.click(within(p2).getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(screen.getByText(/Advogado desativado/)).toBeTruthy());
    expect(post("/desativar")).toMatchObject({ body: { motivo: "NAO_MONITORADO_MAIS" } });
    expect(screen.getAllByText("Desativado").length).toBeGreaterThan(0);
    expect(screen.getByText("Retirado")).toBeTruthy();
  });

  it.each([
    ["POST /api/bff/prazos/vinculos/advogados", 409, "ALREADY_EXISTS", /já existe e está ativo/],
    ["POST /api/bff/prazos/vinculos/advogados", 503, "IDENTITY_KEY_UNAVAILABLE", /chaveiro de identidade não está configurado/],
    ["POST /api/bff/prazos/vinculos/representacoes", 403, "SIGILO_RESTRICTED", /segredo de justiça/],
    ["POST /api/bff/prazos/vinculos/representacoes", 404, "NOT_FOUND", /Registro não encontrado/],
  ])("erro %s %i %s: mensagem em português que NÃO repete o que foi digitado", async (route, status, code, msg) => {
    state.advogados = [adv()];
    server({ [route]: { status, body: { code, message: `detalhe ${OAB} ${PROC}` } } });
    render(<VinculosView />);
    if (route.includes("advogados")) {
      await screen.findByRole("form", { name: "Cadastrar advogado monitorado" });
      fireEvent.change(screen.getByLabelText("UF da OAB"), { target: { value: "DF" } });
      fireEvent.change(screen.getByLabelText("Número da OAB"), { target: { value: OAB } });
      fireEvent.click(screen.getByRole("button", { name: "Cadastrar advogado" }));
    } else {
      await screen.findByRole("form", { name: "Declarar polo representado" });
      fireEvent.change(screen.getByLabelText("Número do processo"), { target: { value: PROC } });
      fireEvent.change(screen.getByLabelText("Advogado"), { target: { value: ADV } });
      fireEvent.click(screen.getByRole("button", { name: "Declarar polo" }));
    }
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(msg);
    expect(alert.textContent).not.toContain(OAB); // a mensagem do servidor (que poderia ecoar dados) nunca é exibida
    expect(alert.textContent).not.toContain(PROC);
  });

  it("não há nenhum controle de exclusão e nenhum código técnico cru na tela", async () => {
    state.advogados = [adv(), adv({ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", status: "INACTIVE" })];
    state.vinculos = [vin(), vin({ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", status: "SUPERSEDED", polo: "PASSIVO" })];
    server();
    render(<VinculosView />);
    await screen.findByRole("form", { name: "Declarar polo representado" });
    expect(screen.queryByRole("button", { name: /excluir|apagar|remover|deletar|eliminar/i })).toBeNull();
    const txt = document.body.textContent ?? "";
    expect(txt).not.toMatch(/\b(ACTIVE|INACTIVE|SUPERSEDED|WITHDRAWN|ATIVO|PASSIVO|TERCEIRO|HUMAN)\b/);
    expect(txt).toMatch(/Substituído por correção/);
    expect(txt).not.toMatch(/\d{20}/);
    // histórico (substituído) não oferece ações
    const rows = screen.getAllByRole("row").filter((r) => r.textContent?.includes("Substituído por correção"));
    expect(within(rows[0]!).queryByRole("button")).toBeNull();
  });

  it("integrada à seção Prazos: a aba Vínculos carrega a gestão", async () => {
    state.advogados = [adv()];
    server();
    render(<PrazosView />);
    fireEvent.click(screen.getByRole("tab", { name: "Vínculos" }));
    expect(await screen.findByRole("form", { name: "Cadastrar advogado monitorado" })).toBeTruthy();
    expect(calls.some((c) => c.url === "/api/bff/prazos/vinculos/advogados")).toBe(true);
  });
});
