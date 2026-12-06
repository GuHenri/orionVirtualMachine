// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { forwardAdmin, forwardAuth } from "./bff";

afterEach(() => vi.unstubAllGlobals());

describe("BFF de autenticação", () => {
  it("só repassa ações conhecidas; o resto é 404 e nada chega à API", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const req = new Request("http://orion.test/x", { method: "POST", body: "{}" });
    for (const path of ["", "login", "../v1/me", "entrar/x", "admin", "sessao"]) expect((await forwardAuth(req, "POST", path)).status, path).toBe(404);
    expect((await forwardAuth(req, "GET", "entrar")).status).toBe(404);
    expect((await forwardAdmin(req, "GET", ["oab-verificacoes", "nao-e-uuid"])).status).toBe(404);
    expect((await forwardAdmin(req, "GET", ["outra-coisa"])).status).toBe(404);
    expect((await forwardAdmin(req, "POST", ["oab-verificacoes", "11111111-1111-4111-8111-111111111111", "apagar"])).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("repassa sessão, CSRF e IP; devolve Set-Cookie, Retry-After e nunca permite cache", async () => {
    const upstream = new Response(JSON.stringify({ escopo: "TENANT" }), { status: 200, headers: { "content-type": "application/json", "retry-after": "7" } });
    upstream.headers.append("set-cookie", "jid=novo; HttpOnly; Path=/");
    const fetchMock = vi.fn(async () => upstream);
    vi.stubGlobal("fetch", fetchMock);
    const req = new Request("http://orion.test/x", {
      method: "POST",
      body: JSON.stringify({ email: "a@b.test" }),
      headers: { cookie: "jid=1", "x-csrf-token": "t", "x-forwarded-for": "203.0.113.9, 10.0.0.1", authorization: "Bearer nao-repassar" },
    });
    const res = await forwardAuth(req, "POST", "entrar");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("retry-after")).toBe("7");
    expect(res.headers.getSetCookie()).toEqual(["jid=novo; HttpOnly; Path=/"]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toMatch(/\/v1\/auth\/entrar$/);
    expect(init.headers).toMatchObject({ cookie: "jid=1", "x-csrf-token": "t", "x-forwarded-for": "203.0.113.9" });
    expect(init.headers).not.toHaveProperty("authorization");
  });

  it("API fora do ar: 502 sem detalhes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNREFUSED 127.0.0.1");
      }),
    );
    const res = await forwardAuth(new Request("http://orion.test/x"), "GET", "sessao");
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("ECONNREFUSED");
  });
});
