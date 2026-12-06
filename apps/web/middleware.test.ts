// @vitest-environment node
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { middleware } from "./middleware";

const req = (path: string, init: { cookie?: string; headers?: Record<string, string> } = {}) =>
  new NextRequest(`http://orion.test${path}`, { headers: { ...(init.cookie ? { cookie: init.cookie } : {}), ...(init.headers ?? {}) } });

describe("middleware: barreira otimista com negação por padrão", () => {
  it("deslogado em rota privada vai a /login?returnTo=<rota original>", () => {
    const res = middleware(req("/prazos?aba=2"));
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("returnTo")).toBe("/prazos?aba=2");
  });

  it("atrás de proxy ou túnel, o redirecionamento usa o endereço público (cabeçalho Host), não o interno do servidor", () => {
    const interno = new NextRequest("https://localhost:3000/mission-control", { headers: { host: "orion.example" } });
    expect(middleware(interno).headers.get("location")).toBe("https://orion.example/login?returnTo=%2Fmission-control");
    const comPorta = new NextRequest("http://localhost:3000/prazos", { headers: { host: "127.0.0.1:3000" } });
    expect(middleware(comPorta).headers.get("location")).toBe("http://127.0.0.1:3000/login?returnTo=%2Fprazos");
  });

  it("BFF privado sem sessão responde 401 JSON, sem redirecionar", async () => {
    for (const p of ["/api/bff/prazos", "/api/bff/lab/sessao", "/api/bff/auth/sessao", "/api/bff/admin/oab-verificacoes"]) {
      const res = middleware(req(p));
      expect(res.status, p).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect((await res.json()).code).toBe("UNAUTHENTICATED");
    }
  });

  it("rotas públicas passam sem cookie (e também não são cacheadas, pois dependem da sessão)", () => {
    for (const p of ["/login", "/cadastro", "/confirmar-email?token=x", "/recuperar-senha", "/redefinir-senha", "/privacidade", "/api/bff/auth/entrar"]) {
      const res = middleware(req(p));
      expect(res.status, p).toBe(200);
      expect(res.headers.get("location"), p).toBeNull();
      expect(res.headers.get("cache-control"), p).toBe("private, no-store, max-age=0");
    }
  });

  it("rota privada com cookie passa, nunca vai para cache compartilhado e o caminho original não pode ser forjado", () => {
    const res = middleware(req("/prazos", { cookie: "jid=abc", headers: { "x-orion-path": "/forjado" } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    expect(res.headers.get("vary")).toBe("Cookie");
    expect(res.headers.get("x-middleware-request-x-orion-path")).toBe("/prazos");
  });
});
