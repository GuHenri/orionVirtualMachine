import { describe, expect, it } from "vitest";
import { decideAccess, destinationFor, isPublicPath, landingFor, safeReturnTo } from "./routes";

describe("mapa de rotas e negação por padrão", () => {
  it("páginas públicas explícitas e documentos legais; o resto é privado", () => {
    for (const p of ["/", "/login", "/cadastro", "/confirmar-email", "/recuperar-senha", "/redefinir-senha", "/privacidade", "/termos"]) {
      expect(isPublicPath(p), p).toBe(true);
    }
    for (const p of ["/mission-control", "/prazos", "/prazos/123", "/laboratorio", "/laboratorio/explorador", "/onboarding/verificacao", "/admin/verificacoes", "/dashboard", "/processos", "/clientes", "/configuracoes", "/qualquer-coisa", "/LOGIN", "/login-falso", "//login"]) {
      expect(isPublicPath(p), p).toBe(false);
    }
  });

  it("BFF: só as ações de entrada são públicas; dados e administração exigem sessão", () => {
    for (const a of ["cadastro", "cadastro/confirmar", "cadastro/cancelar", "entrar", "sair", "verificar-email", "reenviar-confirmacao", "recuperar-senha", "redefinir-senha"]) {
      expect(isPublicPath(`/api/bff/auth/${a}`), a).toBe(true);
    }
    for (const p of ["/api/bff/auth/sessao", "/api/bff/auth/onboarding", "/api/bff/auth/onboarding/descoberta", "/api/bff/auth/escritorios/selecionar", "/api/bff/prazos", "/api/bff/prazos/automacao/oab", "/api/bff/lab/sessao", "/api/bff/admin/oab-verificacoes", "/api/bff/auth/entrar/../sessao"]) {
      expect(isPublicPath(p), p).toBe(false);
    }
  });

  it("deslogado em rota privada: login (página) ou 401 (API); logado segue", () => {
    expect(decideAccess("/prazos", false)).toEqual({ kind: "redirect-login" });
    expect(decideAccess("/api/bff/prazos", false)).toEqual({ kind: "unauthorized" });
    expect(decideAccess("/prazos", true)).toEqual({ kind: "next", private: true });
    expect(decideAccess("/login", false)).toEqual({ kind: "next", private: false });
  });
});

describe("returnTo seguro (sem redirecionamento aberto)", () => {
  it("aceita só caminhos internos de áreas privadas conhecidas", () => {
    expect(safeReturnTo("/prazos")).toBe("/prazos");
    expect(safeReturnTo("/prazos?x=1&y=2")).toBe("/prazos?x=1&y=2");
    expect(safeReturnTo("/laboratorio/explorador?processo=123")).toBe("/laboratorio/explorador?processo=123");
    expect(safeReturnTo("/mission-control#topo")).toBe("/mission-control");
  });

  it.each([
    "https://evil.example",
    "http://evil.example/prazos",
    "//evil.example",
    "///evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "/%2F%2Fevil.example",
    "/%5Cevil.example",
    "javascript:alert(1)",
    "data:text/html,x",
    "/prazos\r\nLocation: https://evil.example",
    "/prazos\u0000",
    "evil.example",
    "prazos",
    "/api/bff/auth/sair",
    "/login",
    "/cadastro",
    "/%E0%A4%A",
    "",
    `/${"a".repeat(600)}`,
  ])("recusa %j e cai no padrão", (bad) => {
    expect(safeReturnTo(bad)).toBe("/mission-control");
  });

  it("recusa tipos inesperados", () => {
    for (const v of [null, undefined, 42, {}, ["/prazos"]]) expect(safeReturnTo(v)).toBe("/mission-control");
  });
});

describe("regras de redirecionamento por estado", () => {
  it("cada estado leva à etapa permitida", () => {
    expect(destinationFor({ escopo: "IDENTITY", onboardingEstado: "ACTIVE" })).toBe("/escolher-escritorio");
    expect(destinationFor({ escopo: "TENANT", onboardingEstado: "EMAIL_UNVERIFIED" })).toBe("/confirmar-email");
    expect(destinationFor({ escopo: "TENANT", onboardingEstado: "IDENTITY_REJECTED" })).toBe("/onboarding/verificacao");
    expect(destinationFor({ escopo: "TENANT", onboardingEstado: "ACTIVE_DECLARED" })).toBe("/prazos");
    expect(destinationFor({ escopo: "TENANT", onboardingEstado: "ACTIVE" })).toBe("/mission-control");
  });

  it("returnTo só vale para cadastro liberado; pendências ignoram o destino pedido", () => {
    expect(landingFor({ escopo: "TENANT", onboardingEstado: "ACTIVE" }, "/prazos")).toBe("/prazos");
    expect(landingFor({ escopo: "TENANT", onboardingEstado: "ACTIVE" }, "https://evil.example")).toBe("/mission-control");
    expect(landingFor({ escopo: "TENANT", onboardingEstado: "IDENTITY_REJECTED" }, "/prazos")).toBe("/onboarding/verificacao");
    // OAB autodeclarada já opera: aceita um returnTo válido e, sem ele, cai em /prazos (onde a busca automática aparece)
    expect(landingFor({ escopo: "TENANT", onboardingEstado: "ACTIVE_DECLARED" }, "/mission-control")).toBe("/mission-control");
    expect(landingFor({ escopo: "TENANT", onboardingEstado: "ACTIVE_DECLARED" }, "https://evil.example")).toBe("/prazos");
    expect(landingFor({ escopo: "TENANT", onboardingEstado: "ACTIVE_DECLARED" }, undefined)).toBe("/prazos");
    expect(landingFor({ escopo: "TENANT", onboardingEstado: "EMAIL_UNVERIFIED" }, "/prazos")).toBe("/confirmar-email");
  });
});
