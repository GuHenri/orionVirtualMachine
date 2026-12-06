import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as listar, POST as gerar } from "./route";
import { GET as detalhe } from "./[id]/route";
import { POST as acao } from "./[id]/[acao]/route";
import { POST as acaoPrazo } from "../prazos/[id]/[acao]/route";

// BFF da análise com IA e das decisões de prazo: só encaminha sessão, CSRF e corpo; quem autoriza é a API. Dados sintéticos.
const ID = "11111111-1111-4111-8111-111111111111";
const ctx = (id: string, acao?: string) => ({ params: Promise.resolve({ id, acao: acao ?? "" }) });
const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost:3000/api/bff/${path}`, { method, headers: { "content-type": "application/json", cookie: "jid=sessao-sintetica; jcsrf=tok", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

afterEach(() => vi.unstubAllGlobals());

function stub(status = 200, body: unknown = { ok: true }) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
}
const lastCall = (fn: ReturnType<typeof stub>) => fn.mock.calls.at(-1)! as unknown as [string, RequestInit];
const hdr = (init: RequestInit) => init.headers as Record<string, string>;

describe("BFF de análises processuais", () => {
  it("listagem e detalhe encaminham só a sessão e a query string", async () => {
    const fn = stub(200, { itens: [] });
    expect((await listar(req("GET", "analises?status=REVIEW_REQUIRED"))).status).toBe(200);
    let [url, init] = lastCall(fn);
    expect(url).toBe("http://127.0.0.1:3001/v1/analises-processuais?status=REVIEW_REQUIRED");
    expect(hdr(init).cookie).toContain("jid=");
    expect(hdr(init)["x-csrf-token"]).toBeUndefined();
    await detalhe(req("GET", `analises/${ID}`), ctx(ID));
    [url] = lastCall(fn);
    expect(url).toBe(`http://127.0.0.1:3001/v1/analises-processuais/${ID}`);
  });

  it("gerar encaminha sessão, CSRF, idempotência e corpo; status e corpo da API voltam intactos e sem cache", async () => {
    const fn = stub(403, { code: "SIGILO_NAO_VERIFICADO" });
    const corpo = { processNumber: "42", confidentiality: "UNKNOWN", coverage: { djen: "ok" }, publications: [], movements: [] };
    const res = await gerar(req("POST", "analises", corpo, { "x-csrf-token": "tok", "idempotency-key": "k-1" }));
    expect([res.status, await res.json()]).toEqual([403, { code: "SIGILO_NAO_VERIFICADO" }]);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const [url, init] = lastCall(fn);
    expect(url).toBe("http://127.0.0.1:3001/v1/analises-processuais");
    expect(init.method).toBe("POST");
    expect([hdr(init)["x-csrf-token"], hdr(init)["idempotency-key"]]).toEqual(["tok", "k-1"]);
    expect(JSON.parse(String(init.body))).toEqual(corpo);
  });

  it("ações humanas: só rejeitar, aprovar e publicar chegam à API", async () => {
    const fn = stub();
    for (const a of ["rejeitar", "aprovar", "publicar"]) {
      await acao(req("POST", `analises/${ID}/${a}`, {}, { "x-csrf-token": "tok" }), ctx(ID, a));
      expect(lastCall(fn)[0]).toBe(`http://127.0.0.1:3001/v1/analises-processuais/${ID}/${a}`);
    }
    const calls = fn.mock.calls.length;
    expect((await acao(req("POST", `analises/${ID}/apagar`, {}), ctx(ID, "apagar"))).status).toBe(404);
    expect((await acao(req("POST", "analises/x/aprovar", {}), ctx("../../admin", "aprovar"))).status).toBe(400);
    expect((await detalhe(req("GET", "analises/x"), ctx("nao-e-uuid"))).status).toBe(400);
    expect(fn.mock.calls.length).toBe(calls);
  });

  it("API fora do ar vira 502 API_UNREACHABLE", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED"); }));
    const res = await listar(req("GET", "analises"));
    expect([res.status, (await res.json()).code]).toEqual([502, "API_UNREACHABLE"]);
  });
});

describe("BFF de decisão de prazos", () => {
  it("confirmar, corrigir e descartar encaminham para a API com CSRF; outras ações e ids inválidos param no BFF", async () => {
    const fn = stub();
    for (const a of ["confirmar", "corrigir", "descartar"]) {
      await acaoPrazo(req("POST", `prazos/${ID}/${a}`, { justificativa: "motivo sintético" }, { "x-csrf-token": "tok" }), ctx(ID, a));
      const [url, init] = lastCall(fn);
      expect(url).toBe(`http://127.0.0.1:3001/v1/prazos/${ID}/${a}`);
      expect(hdr(init)["x-csrf-token"]).toBe("tok");
    }
    const calls = fn.mock.calls.length;
    expect((await acaoPrazo(req("POST", `prazos/${ID}/cancelar`, {}), ctx(ID, "cancelar"))).status).toBe(404);
    expect((await acaoPrazo(req("POST", "prazos/x/confirmar", {}), ctx("x", "confirmar"))).status).toBe(400);
    expect(fn.mock.calls.length).toBe(calls);
  });
});
