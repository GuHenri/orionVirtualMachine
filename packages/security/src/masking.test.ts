import { describe, expect, it } from "vitest";
import { maskProcessNumber } from "./masking";

// Dados sintéticos.
describe("maskProcessNumber", () => {
  it("número CNJ: esconde sequencial e dígito, mantém ano/justiça/tribunal/origem", () => {
    expect(maskProcessNumber("07009001020268070001")).toBe("•••••••-••.2026.8.07.0001");
  });

  it("outro formato: só os 4 últimos caracteres", () => {
    expect(maskProcessNumber("ABC123456")).toBe("•••••3456");
    expect(maskProcessNumber("12")).toBe("12");
  });
});
