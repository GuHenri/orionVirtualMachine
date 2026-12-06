import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DecisaoPrazo } from "./DecisaoPrazo";
import { PrazosView } from "./PrazosView";
import type { PrazoView } from "./types";

// Decisão humana sobre prazos (#49). Fixtures 100% sintéticas.
const ID = "11111111-1111-4111-8111-111111111111";
const prazo = (over: Partial<PrazoView> = {}): PrazoView => ({
  id: ID,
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
  destinatario: { classe: "PROBABLE", aviso: "aviso" },
  possuiAvisoInformativo: false,
  exigeRevisao: false,
  motivoDaRevisao: null,
  alerta: { level: "ATE_3_DIAS", daysUntilDue: 3, flags: [] },
  ...over,
});

type Call = { method: string; url: string; body: unknown; headers: Record<string, string> };
let calls: Call[];

function server(resposta: { status: number; body: unknown } = { status: 200, body: { ok: true } }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: (init?.headers ?? {}) as Record<string, string> });
      if (method === "GET" && url === "/api/bff/prazos") return new Response(JSON.stringify({ itens: [prazo()], pagina: 1, limite: 50 }), { status: 200 });
      if (method === "GET" && url === `/api/bff/prazos/${ID}`) return new Response(JSON.stringify({ prazo: { ...prazo(), calculoCompleto: null }, revisoes: [] }), { status: 200 });
      return new Response(JSON.stringify(resposta.body), { status: resposta.status });
    }),
  );
}

beforeEach(() => {
  calls = [];
  document.cookie = "jcsrf=tok-sintetico";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const justificar = (t: string) => fireEvent.change(screen.getByLabelText(/Justificativa/), { target: { value: t } });
const post = () => calls.find((c) => c.method === "POST")!;

describe("DecisaoPrazo", () => {
  it("confirma o vencimento sugerido com CSRF e chave idempotente, sem exigir justificativa", async () => {
    server();
    const onDecidido = vi.fn();
    render(<DecisaoPrazo prazo={prazo()} onDecidido={onDecidido} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirmar vencimento 24/03/2026" }));
    await waitFor(() => expect(onDecidido).toHaveBeenCalled());
    expect(post().url).toBe(`/api/bff/prazos/${ID}/confirmar`);
    expect(post().body).toEqual({});
    expect(post().headers["x-csrf-token"]).toBe("tok-sintetico");
    expect(post().headers["idempotency-key"]).toBeTruthy();
  });

  it("corrigir e descartar só liberam com justificativa de 10+ caracteres (e data, para corrigir)", async () => {
    server();
    render(<DecisaoPrazo prazo={prazo()} onDecidido={() => {}} />);
    const corrigir = screen.getByRole("button", { name: "Corrigir data" }) as HTMLButtonElement;
    const descartar = screen.getByRole("button", { name: "Descartar prazo" }) as HTMLButtonElement;
    expect([corrigir.disabled, descartar.disabled]).toEqual([true, true]);
    justificar("curta");
    expect(descartar.disabled).toBe(true);
    justificar("Data conferida nos autos.");
    expect([corrigir.disabled, descartar.disabled]).toEqual([true, false]);
    fireEvent.change(screen.getByLabelText(/Vencimento conferido/), { target: { value: "2026-03-25" } });
    fireEvent.click(corrigir);
    await waitFor(() => expect(post()).toBeDefined());
    expect(post().url).toBe(`/api/bff/prazos/${ID}/corrigir`);
    expect(post().body).toEqual({ vencimento: "2026-03-25", justificativa: "Data conferida nos autos." });
  });

  it("erro da API vira mensagem em português (cálculo não validado)", async () => {
    server({ status: 409, body: { code: "CALC_NOT_VALIDATED" } });
    render(<DecisaoPrazo prazo={prazo()} onDecidido={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Confirmar vencimento/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("Corrigir data");
  });

  it("sem cálculo do sistema não dá para confirmar; prazo já decidido não mostra ações", () => {
    server();
    const { rerender } = render(<DecisaoPrazo prazo={prazo({ calculo: { ...prazo().calculo, vencimentoSugerido: null } })} onDecidido={() => {}} />);
    expect((screen.getByRole("button", { name: /Confirmar \(sem cálculo/ }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<DecisaoPrazo prazo={prazo({ status: "CONFIRMED" })} onDecidido={() => {}} />);
    expect(screen.queryByRole("region", { name: "Decisão sobre o prazo" })).toBeNull();
  });
});

describe("PrazosView com decisão", () => {
  it("só mostra as ações a quem tem deadline:confirm", async () => {
    server();
    const { unmount } = render(<PrazosView canConfirm={false} />);
    fireEvent.click(await screen.findByRole("button", { name: /Ver cálculo do prazo/ }));
    await screen.findByRole("region", { name: "Detalhe do prazo" });
    await screen.findByText(/Revisões registradas/);
    expect(screen.queryByRole("region", { name: "Decisão sobre o prazo" })).toBeNull();
    unmount();
    render(<PrazosView canConfirm />);
    fireEvent.click(await screen.findByRole("button", { name: /Ver cálculo do prazo/ }));
    expect(await screen.findByRole("region", { name: "Decisão sobre o prazo" })).toBeTruthy();
  });
});
