import { existsSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isPublicPath } from "../../../lib/routes";
import { GET as health } from "./health/route";

// Rotas legadas do BFF: dados sintéticos; a API é simulada pelo fetch global.
afterEach(() => vi.unstubAllGlobals());

describe("BFF: health e fim do login antigo (#80)", () => {
  it("API fora do ar: health responde 502 API_UNREACHABLE, sem exceção não tratada", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    const h = await health();
    expect([h.status, (await h.json()).code]).toEqual([502, "API_UNREACHABLE"]);
  });

  it("o login antigo com escritório não existe mais no BFF e não é rota pública", () => {
    expect(existsSync(path.join(__dirname, "login", "route.ts"))).toBe(false);
    expect(isPublicPath("/api/bff/login")).toBe(false);
    expect(isPublicPath("/api/bff/auth/entrar")).toBe(true);
    expect(isPublicPath("/api/bff/health")).toBe(true);
  });
});
