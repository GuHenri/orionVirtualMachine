import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as getAdvogados, POST as postAdvogados } from "./advogados/route";
import { POST as desativar } from "./advogados/[id]/desativar/route";
import { GET as getRepresentacoes, POST as postRepresentacoes } from "./representacoes/route";
import { POST as corrigir } from "./representacoes/[id]/corrigir/route";
import { POST as retirar } from "./representacoes/[id]/retirar/route";
import { POST as reclassificar } from "./representacoes/[id]/reclassificar/route";

// BFF dos vínculos: só encaminha sessão e CSRF para a API; a autorização e a flag são validadas no backend.
const ID = "11111111-1111-4111-8111-111111111111";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost:3000/api/bff/prazos/vinculos/${path}`, { method, headers: { "content-type": "application/json", cookie: "jid=sessao-sintetica; jcsrf=tok", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

afterEach(() => vi.unstubAllGlobals());

function stub(status = 200, body: unknown = { ok: true }) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
}
const lastCall = (fn: ReturnType<typeof stub>) => fn.mock.calls.at(-1)! as unknown as [string, RequestInit];

describe("BFF de vínculos", () => {
  it("leituras encaminham só a sessão para a rota certa da API", async () => {
    const fn = stub(200, { itens: [] });
    expect((await getAdvogados(req("GET", "advogados"))).status).toBe(200);
    let [url, init] = lastCall(fn);
    expect(url).toBe("http://127.0.0.1:3001/v1/prazos/vinculos/advogados");
    expect((init.headers as Record<string, string>).cookie).toContain("jid=");
    expect((init.headers as Record<string, string>)["x-csrf-token"]).toBeUndefined();
    await getRepresentacoes(req("GET", "representacoes?processo=123"));
    [url] = lastCall(fn);
    expect(url).toBe("http://127.0.0.1:3001/v1/prazos/vinculos/representacoes?processo=123");
  });

  it("escritas encaminham sessão, CSRF e corpo; a resposta e o status da API voltam intactos", async () => {
    const fn = stub(201, { id: ID, uf: "DF", oabHint: "••321" });
    const res = await postAdvogados(req("POST", "advogados", { uf: "DF", numeroOab: "123" }, { "x-csrf-token": "tok" }));
    expect([res.status, await res.json()]).toEqual([201, { id: ID, uf: "DF", oabHint: "••321" }]);
    const [url, init] = lastCall(fn);
    expect(url).toBe("http://127.0.0.1:3001/v1/prazos/vinculos/advogados");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["x-csrf-token"]).toBe("tok");
    expect(JSON.parse(String(init.body))).toEqual({ uf: "DF", numeroOab: "123" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    await postRepresentacoes(req("POST", "representacoes", { numeroProcesso: "1", advogadoId: ID, polo: "ATIVO" }, { "x-csrf-token": "tok" }));
    expect(lastCall(fn)[0]).toBe("http://127.0.0.1:3001/v1/prazos/vinculos/representacoes");
  });

  it("rotas por id: encaminham para a ação certa", async () => {
    const fn = stub();
    for (const [h, base, action] of [
      [desativar, "advogados", "desativar"],
      [corrigir, "representacoes", "corrigir"],
      [retirar, "representacoes", "retirar"],
      [reclassificar, "representacoes", "reclassificar"],
    ] as const) {
      await h(req("POST", `${base}/${ID}/${action}`, {}, { "x-csrf-token": "tok" }), ctx(ID));
      expect(lastCall(fn)[0]).toBe(`http://127.0.0.1:3001/v1/prazos/vinculos/${base}/${ID}/${action}`);
    }
  });

  it("identificador inválido é recusado no BFF (400) sem chamar a API", async () => {
    const fn = stub();
    for (const h of [desativar, corrigir, retirar, reclassificar]) {
      const res = await h(req("POST", "x/../../y", {}), ctx("../../etc/passwd"));
      expect([res.status, (await res.json()).code]).toEqual([400, "VALIDATION_ERROR"]);
    }
    expect(fn).not.toHaveBeenCalled();
  });

  it("erros do backend (flag desligada, sem permissão, sessão) passam sem alteração; API fora do ar vira 502", async () => {
    stub(403, { code: "LINKS_DISABLED" });
    expect((await (await getAdvogados(req("GET", "advogados"))).json()).code).toBe("LINKS_DISABLED");
    stub(403, { code: "ACCESS_DENIED" });
    expect((await postAdvogados(req("POST", "advogados", {}, { "x-csrf-token": "t" }))).status).toBe(403);
    stub(401, { code: "UNAUTHENTICATED" });
    expect((await getRepresentacoes(req("GET", "representacoes"))).status).toBe(401);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED"); }));
    const down = await getAdvogados(req("GET", "advogados"));
    expect([down.status, (await down.json()).code]).toEqual([502, "API_UNREACHABLE"]);
  });

  it("não há rota de exclusão: o BFF só expõe GET e POST de vínculos", async () => {
    const mods = await Promise.all([import("./advogados/route"), import("./representacoes/route"), import("./advogados/[id]/desativar/route"), import("./representacoes/[id]/corrigir/route")]);
    for (const m of mods) {
      for (const verb of ["DELETE", "PUT", "PATCH"]) expect((m as Record<string, unknown>)[verb], verb).toBeUndefined();
    }
  });
});
