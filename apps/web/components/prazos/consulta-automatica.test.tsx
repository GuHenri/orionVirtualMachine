import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getExecucoes } from "../../app/api/bff/prazos/automacao/execucoes/route";
import { POST as postOab } from "../../app/api/bff/prazos/automacao/oab/route";
import { ConsultaAutomatica } from "./ConsultaAutomatica";

// Dados 100% sintéticos. A OAB digitada nunca pode voltar à tela, ao armazenamento do navegador ou a uma URL.
const OAB = "7654321";
type Call = { method: string; url: string; body: unknown; csrf: string | null };
let calls: Call[];

const run = (over: object = {}) => ({
  id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", status: "RUNNING", etapa: "DISCOVERY", processosEncontrados: 0, processosAnalisados: 0, publicacoesLidas: 0, prazosCriados: 0,
  semIndicioDePrazo: 0, sigiloNaoVerificado: 0, codigoDaFalha: null, ...over,
});

function server(list: () => object[], post?: { status: number; body: unknown }) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined, csrf: headers["x-csrf-token"] ?? null });
    if (method === "GET" && url === "/api/bff/prazos/automacao/execucoes") return new Response(JSON.stringify({ itens: list() }), { status: 200 });
    if (method === "POST" && url === "/api/bff/prazos/automacao/oab") return new Response(JSON.stringify(post?.body ?? run()), { status: post?.status ?? 202 });
    return new Response(JSON.stringify({ code: "NOT_FOUND" }), { status: 404 });
  }));
}

beforeEach(() => {
  calls = [];
  document.cookie = "jcsrf=tok-sintetico";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const fill = () => {
  fireEvent.change(screen.getByLabelText("UF da OAB a consultar"), { target: { value: "df" } });
  fireEvent.change(screen.getByLabelText("Número da OAB a consultar"), { target: { value: OAB } });
};

describe("consulta automática por OAB (tela)", () => {
  it("envia UF e OAB no corpo com CSRF, limpa os campos e nunca mostra a OAB de volta", async () => {
    let items: object[] = [];
    server(() => items);
    render(<ConsultaAutomatica />);
    await waitFor(() => expect(calls.some((c) => c.method === "GET")).toBe(true));
    const button = screen.getByRole("button", { name: "Cadastrar e consultar" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fill();
    items = [run()];
    fireEvent.click(button);
    expect(await screen.findByText("Em andamento")).toBeTruthy();
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toEqual({ uf: "DF", numeroOab: OAB });
    expect(post.csrf).toBe("tok-sintetico");
    expect((screen.getByLabelText("Número da OAB a consultar") as HTMLInputElement).value).toBe("");
    expect(document.body.textContent).not.toContain(OAB);
    expect(calls.every((c) => !c.url.includes(OAB))).toBe(true);
    // Em andamento: não permite iniciar outra.
    fill();
    expect((screen.getByRole("button", { name: "Cadastrar e consultar" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("acompanha o andamento, avisa que nada é confirmado e chama onFinished ao concluir", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let items: object[] = [run({ etapa: "ANALYSIS", processosEncontrados: 10, processosAnalisados: 3 })];
    server(() => items);
    const onFinished = vi.fn();
    render(<ConsultaAutomatica onFinished={onFinished} />);
    expect(await screen.findByText(/Consultando o sigilo/)).toBeTruthy();
    expect(screen.getByText(/Processos analisados: 3/)).toBeTruthy();
    expect(document.body.textContent).toMatch(/nenhum prazo é confirmado automaticamente/);
    items = [run({ status: "COMPLETED", etapa: "DONE", processosEncontrados: 10, processosAnalisados: 10, publicacoesLidas: 14, prazosCriados: 12, semIndicioDePrazo: 2, sigiloNaoVerificado: 9 })];
    await vi.advanceTimersByTimeAsync(5_100);
    expect(await screen.findByText("Concluída")).toBeTruthy();
    expect(screen.getByText(/Sugestões de prazo criadas: 12/)).toBeTruthy();
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it.each([
    [403, "AUTOMATION_DISABLED", /desligada neste ambiente/],
    [409, "AUTOMATION_BUSY", /em andamento/],
    [503, "IDENTITY_KEY_UNAVAILABLE", /chaveiro de identidade/],
  ])("erro %s %s: mensagem em português que não repete a OAB", async (status, code, msg) => {
    server(() => [], { status, body: { code } });
    render(<ConsultaAutomatica />);
    await waitFor(() => expect(calls.some((c) => c.method === "GET")).toBe(true));
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar e consultar" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(msg);
    expect(document.body.textContent).not.toContain(OAB);
  });

  it("explica falhas parciais com o código mapeado e sem texto técnico cru", async () => {
    server(() => [run({ status: "PARTIAL", etapa: "DONE", codigoDaFalha: "DATAJUD_RATE_LIMITED" })]);
    render(<ConsultaAutomatica />);
    expect(await screen.findByText(/O DataJud limitou as consultas/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("DATAJUD_RATE_LIMITED");
  });
});

describe("BFF da consulta automática", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("encaminha sessão, CSRF e corpo para a API; a leitura só leva a sessão", async () => {
    const fn = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 202 }));
    vi.stubGlobal("fetch", fn);
    const headers = { "content-type": "application/json", cookie: "jid=sessao-sintetica; jcsrf=tok", "x-csrf-token": "tok" };
    expect((await postOab(new Request("http://localhost:3000/api/bff/prazos/automacao/oab", { method: "POST", headers, body: JSON.stringify({ uf: "DF", numeroOab: OAB }) }))).status).toBe(202);
    let [url, init] = fn.mock.calls.at(-1)! as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:3001/v1/prazos/automacao/oab");
    expect((init.headers as Record<string, string>)["x-csrf-token"]).toBe("tok");
    expect(JSON.parse(String(init.body))).toEqual({ uf: "DF", numeroOab: OAB });
    await getExecucoes(new Request("http://localhost:3000/api/bff/prazos/automacao/execucoes", { headers: { cookie: "jid=sessao-sintetica" } }));
    [url, init] = fn.mock.calls.at(-1)! as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:3001/v1/prazos/automacao/execucoes");
    expect((init.headers as Record<string, string>)["x-csrf-token"]).toBeUndefined();
  });
});
