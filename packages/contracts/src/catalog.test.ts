import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACCESS_PROFILES, CAPABILITIES, PROFILE_CAPABILITIES } from "./catalog";

describe("profile capabilities", () => {
  it("does not grant conflict:waive to lawyer by default", () => {
    expect(PROFILE_CAPABILITIES.lawyer).not.toContain("conflict:waive");
  });

  it("só o advogado confirma prazos (D-013): deadline:confirm não vai a perfis de apoio, leitura ou administração", () => {
    expect(PROFILE_CAPABILITIES.lawyer).toContain("deadline:confirm");
    for (const code of ACCESS_PROFILES) {
      if (code !== "lawyer") expect(PROFILE_CAPABILITIES[code], code).not.toContain("deadline:confirm");
    }
  });

  it("só o advogado aprova/publica artefatos de IA (ADR 005): ai:approve é exclusivo do lawyer", () => {
    expect(PROFILE_CAPABILITIES.lawyer).toContain("ai:approve");
    for (const code of ACCESS_PROFILES) {
      if (code !== "lawyer") expect(PROFILE_CAPABILITIES[code], code).not.toContain("ai:approve");
    }
  });

  it("representation:manage é capability própria, separada de deadline:confirm, e NÃO é concedida a nenhum perfil por padrão (D-021)", () => {
    expect(CAPABILITIES).toContain("representation:manage");
    for (const code of ACCESS_PROFILES) expect(PROFILE_CAPABILITIES[code], code).not.toContain("representation:manage");
  });

  it("a matriz documentada (Docs/domain) é idêntica ao catálogo: fonte única para o provisionamento de perfis", () => {
    const file = path.resolve(__dirname, "..", "..", "..", "Docs", "domain", "role-capability-matrix.json");
    const doc = JSON.parse(readFileSync(file, "utf8")) as Record<string, string[]>;
    expect(Object.keys(doc).sort()).toEqual([...ACCESS_PROFILES].sort());
    for (const code of ACCESS_PROFILES) expect([...doc[code]!].sort(), code).toEqual([...PROFILE_CAPABILITIES[code]].sort());
  });

  it("covers every profile", () => {
    for (const code of ACCESS_PROFILES) {
      expect(PROFILE_CAPABILITIES[code].length).toBeGreaterThan(0);
    }
  });
});
