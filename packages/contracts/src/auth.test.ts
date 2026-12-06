import { describe, expect, it } from "vitest";
import { CAPABILITIES, PROFILE_CAPABILITIES } from "./catalog";
import { DECLARED_LAWYER_CAPABILITIES, ONBOARDING_STATES, RESTRICTED_FOR_DECLARED, SOLO_LAWYER_CAPABILITIES } from "./auth";

describe("OAB autodeclarada: o perfil restrito nunca recebe o que exige representação comprovada", () => {
  it("a lista de capabilities permitidas não intersecta a lista restrita", () => {
    const restricted = new Set<string>(RESTRICTED_FOR_DECLARED);
    expect(DECLARED_LAWYER_CAPABILITIES.filter((c) => restricted.has(c))).toEqual([]);
  });

  it("o perfil restrito é só leitura e simulação", () => {
    expect([...DECLARED_LAWYER_CAPABILITIES].sort()).toEqual(["client:read", "deadline:create"]);
  });

  it("confirmar prazo, representação e administração estão fora do perfil e dentro da lista restrita", () => {
    for (const c of ["deadline:confirm", "representation:manage", "admin:manage"] as const) {
      expect(DECLARED_LAWYER_CAPABILITIES).not.toContain(c);
      expect(RESTRICTED_FOR_DECLARED).toContain(c);
    }
  });

  it("todas as capabilities são conhecidas e o perfil verificado continua sendo um superconjunto do restrito", () => {
    const known = new Set<string>(CAPABILITIES);
    for (const c of [...DECLARED_LAWYER_CAPABILITIES, ...RESTRICTED_FOR_DECLARED]) expect(known.has(c), c).toBe(true);
    for (const c of DECLARED_LAWYER_CAPABILITIES) expect(SOLO_LAWYER_CAPABILITIES).toContain(c);
    expect(SOLO_LAWYER_CAPABILITIES).toEqual([...PROFILE_CAPABILITIES.lawyer, "representation:manage"]);
  });

  it("os estados de onboarding incluem a conta autodeclarada e a rejeitada", () => {
    expect([...ONBOARDING_STATES].sort()).toEqual(["ACTIVE", "ACTIVE_DECLARED", "EMAIL_UNVERIFIED", "IDENTITY_REJECTED"]);
  });
});
