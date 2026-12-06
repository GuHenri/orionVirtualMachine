import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../../app/api/bff/prazos/monitoramento/[...path]/route";
import { Monitoramento, ago, every } from "./Monitoramento";

// Dados 100% sintéticos. A tela nunca recebe nem mostra OAB ou teor: só estado, horários e número do processo.
type Call = { method: string; url: string; csrf: string | null };
let calls: Call[];

const estado = (over: object = {}) => ({
  disponivel: true, ativo: false, intervalos: { djenMinutos: 15, datajudMinutos: 360 }, djen: null, datajud: null, processosMonitorados: 0, naoLidas: 0, ...over,
});

function server(get: () => object, avisos: object[] = []) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ method, url, csrf: headers["x-csrf-token"] ?? null });
    if (method === "GET" && url === "/api/bff/prazos/monitoramento/estado") return new Response(JSON.stringify(get()), { status: 200 });
    if (method === "GET" && url === "/api/bff/prazos/monitoramento/avisos") return new Response(JSON.stringify({ itens: avisos }), { status: 200 });
    if (method === "POST") return new Response(JSON.stringify({}), { status: 200 });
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
});

describe("Monitoramento (Mission Control)", () => {
  it("não aparece quando o recurso está desligado no servidor", async () => {
    server(() => estado({ disponivel: false }));
    const { container } = render(<Monitoramento />);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(container.firstChild).toBeNull();
  });

  it("desligado: explica o que acontece ao ativar e ativa com CSRF", async () => {
    let on = false;
    server(() => estado({ ativo: on }));
    render(<Monitoramento />);
    expect(await screen.findByText(/mesmo com você desconectado/)).toBeTruthy();
    on = true;
    fireEvent.click(screen.getByRole("button", { name: "Ativar monitoramento" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/monitoramento/ativar") && c.csrf === "tok-sintetico")).toBe(true));
    expect(await screen.findByText(/DJEN a cada 15 min · DataJud a cada 6 h/)).toBeTruthy();
  });

  it("ativo: mostra a última consulta e oferece atualizar e pausar", async () => {
    server(() => estado({ ativo: true, djen: { ultimaConsultaEm: new Date(Date.now() - 3 * 60_000).toISOString(), estado: "OK" } }));
    render(<Monitoramento />);
    expect(await screen.findByText(/última consulta há 3 min/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Atualizar agora" }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/monitoramento/atualizar"))).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Pausar" }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/monitoramento/desativar"))).toBe(true));
  });

  it("publicação nova: lista só as 3 primeiras e permite marcar como lidas", async () => {
    const itens = [1, 2, 3, 4].map((i) => ({ id: `id-${i}`, processo: String(i).padStart(20, "0"), disponibilizadaEm: "2026-12-01" }));
    server(() => estado({ ativo: true, naoLidas: 4, djen: { ultimaConsultaEm: null, estado: "OK" } }), itens);
    render(<Monitoramento />);
    const list = await screen.findByRole("list", { name: "Publicações novas" });
    expect(list.querySelectorAll("li")).toHaveLength(3);
    expect(screen.getByText("+1 publicação(ões) nova(s)")).toBeTruthy();
    expect(screen.getAllByText(/01\/12\/2026/).length).toBe(3);
    fireEvent.click(screen.getByRole("button", { name: "Marcar como lidas" }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/monitoramento/avisos/lidos"))).toBe(true));
  });

  it("a contagem excedente vem do total de não lidas, não só dos avisos retornados", async () => {
    const itens = [1, 2, 3, 4].map((i) => ({ id: `id-${i}`, processo: String(i).padStart(20, "0"), disponibilizadaEm: "2026-12-01" }));
    server(() => estado({ ativo: true, naoLidas: 30, djen: { ultimaConsultaEm: null, estado: "OK" } }), itens);
    render(<Monitoramento />);
    expect(await screen.findByText("+27 publicação(ões) nova(s)")).toBeTruthy();
  });

  it("avisa quando o monitoramento parou porque a inscrição deixou de estar ativa", async () => {
    server(() => estado({ ativo: false, djen: { ultimaConsultaEm: null, estado: "OAB_UNAVAILABLE" } }));
    render(<Monitoramento />);
    expect(await screen.findByText(/inscrição OAB não está mais ativa/)).toBeTruthy();
  });
});

describe("formatação", () => {
  it("intervalos", () => {
    expect(every(15)).toBe("15 min");
    expect(every(360)).toBe("6 h");
  });
  it("tempo desde a última consulta", () => {
    const now = Date.parse("2026-12-01T12:00:00Z");
    expect(ago(null, now)).toBe("ainda não consultado");
    expect(ago("2026-12-01T11:59:40Z", now)).toBe("agora há pouco");
    expect(ago("2026-12-01T11:30:00Z", now)).toBe("há 30 min");
    expect(ago("2026-12-01T09:00:00Z", now)).toBe("há 3 h");
    expect(ago("2026-11-27T12:00:00Z", now)).toBe("há 4 dias");
  });
});

describe("BFF do monitoramento", () => {
  const ctx = (path: string[]) => ({ params: Promise.resolve({ path }) });
  it("recusa rotas fora da lista, sem repassar à API", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect((await GET(new Request("http://x/api/bff/prazos/monitoramento/outra"), ctx(["outra"]))).status).toBe(404);
    expect((await POST(new Request("http://x/api/bff/prazos/monitoramento/estado", { method: "POST", body: "{}" }), ctx(["estado"]))).status).toBe(404);
    expect(f).not.toHaveBeenCalled();
  });
  it("repassa as rotas permitidas com sessão e CSRF", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    await POST(new Request("http://x", { method: "POST", body: "{}", headers: { cookie: "jid=s", "x-csrf-token": "t" } }), ctx(["avisos", "lidos"]));
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/v1\/prazos\/monitoramento\/avisos\/lidos$/);
    expect((init.headers as Record<string, string>)["x-csrf-token"]).toBe("t");
  });
});
