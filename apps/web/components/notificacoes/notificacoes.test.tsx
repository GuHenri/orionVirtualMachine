import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationsInbox } from "./NotificationsInbox";
import type { NotificacaoView } from "./types";
import { UNREAD_EVENT } from "./useUnreadCount";

// Central de notificações (#79). Dados 100% sintéticos.
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const item = (id: string, over: Partial<NotificacaoView> = {}): NotificacaoView => ({
  id, tipo: "deadline.review_required", titulo: "Novo prazo aguardando sua revisão", prazoId: "33333333-3333-4333-8333-333333333333",
  nivel: null, processo: "00000000000000000042", vencimento: "2026-11-24", criadaEm: "2026-11-20T10:00:00Z", lidaEm: null, ...over,
});

type Call = { method: string; url: string; headers: Record<string, string> };
let calls: Call[];
let itens: NotificacaoView[];

beforeEach(() => {
  calls = [];
  itens = [item(A), item(B, { processo: null })];
  document.cookie = "jcsrf=tok";
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    calls.push({ method, url, headers: (init.headers ?? {}) as Record<string, string> });
    const unread = () => itens.filter((i) => i.lidaEm === null).length;
    if (method === "POST" && url.endsWith("/lidas")) itens = itens.map((i) => ({ ...i, lidaEm: "2026-11-21T10:00:00Z" }));
    else if (method === "POST") {
      const id = url.split("/").at(-2);
      itens = itens.map((i) => (i.id === id ? { ...i, lidaEm: "2026-11-21T10:00:00Z" } : i));
    }
    const body = method === "POST" ? { naoLidas: unread() } : { itens: url.includes("naoLidas=1") ? itens.filter((i) => !i.lidaEm) : itens, naoLidas: unread() };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("NotificationsInbox", () => {
  it("lista as notificações e não inventa o número quando a API não o envia", async () => {
    render(<NotificationsInbox />);
    expect(await screen.findByText("2 não lidas")).toBeTruthy();
    expect(screen.getByText(/Processo nº 00000000000000000042/)).toBeTruthy();
    expect(screen.getByText(/Processo sem número exibido/)).toBeTruthy();
  });

  it("marca uma como lida com CSRF e avisa o badge do menu", async () => {
    const seen: number[] = [];
    const onEvt = (e: Event) => seen.push((e as CustomEvent<number>).detail);
    window.addEventListener(UNREAD_EVENT, onEvt);
    render(<NotificationsInbox />);
    await screen.findByText("2 não lidas");
    fireEvent.click(screen.getAllByRole("button", { name: "Marcar como lida" })[0]!);
    await screen.findByText("1 não lida");
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toBe(`/api/bff/notificacoes/${A}/lida`);
    expect(post.headers["x-csrf-token"]).toBe("tok");
    expect(seen).toContain(1);
    window.removeEventListener(UNREAD_EVENT, onEvt);
  });

  it("marcar todas zera a contagem", async () => {
    render(<NotificationsInbox />);
    await screen.findByText("2 não lidas");
    fireEvent.click(screen.getByRole("button", { name: "Marcar todas como lidas" }));
    await screen.findByText("Nenhuma notificação não lida");
    expect(calls.some((c) => c.method === "POST" && c.url === "/api/bff/notificacoes/lidas")).toBe(true);
  });

  it("falha da API mostra mensagem, sem lista inventada", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code: "UNAUTHENTICATED" }), { status: 401 })));
    render(<NotificationsInbox />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/sessão expirou/i));
    expect(screen.queryAllByTestId("notificacao")).toHaveLength(0);
  });
});
