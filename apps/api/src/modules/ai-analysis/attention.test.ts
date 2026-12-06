import { describe, expect, it } from "vitest";
import { attentionFor, compareAttention } from "./attention";

const today = "2026-12-01";
const base = { nextDueDate: null, nextDueConfirmed: false, aiPriority: null, lastPublication: null };

describe("prioridade de atenção do escritório", () => {
  it("prazo do motor manda: vencido ou até 3 dias é URGENTE; até 7, ALTA; depois, MEDIA", () => {
    expect(attentionFor({ ...base, nextDueDate: "2026-11-29" }, today)).toMatchObject({ nivel: "URGENTE", diasParaVencer: -2 });
    expect(attentionFor({ ...base, nextDueDate: "2026-12-04" }, today).nivel).toBe("URGENTE");
    expect(attentionFor({ ...base, nextDueDate: "2026-12-08" }, today).nivel).toBe("ALTA");
    expect(attentionFor({ ...base, nextDueDate: "2026-12-30" }, today).nivel).toBe("MEDIA");
    expect(attentionFor(base, today)).toEqual({ nivel: "BAIXA", diasParaVencer: null, motivos: [] });
  });

  it("prazo extraído aguardando conferência, mesmo sem data, eleva para MEDIA", () => {
    expect(attentionFor({ ...base, toReview: 2 }, today)).toEqual({ nivel: "MEDIA", diasParaVencer: null, motivos: ["2 prazo(s) aguardando sua conferência"] });
    expect(attentionFor({ ...base, nextDueDate: "2026-12-02", toReview: 1 }, today).nivel).toBe("URGENTE");
  });

  it("a IA só eleva a prioridade e sempre aparece como sujeita a revisão", () => {
    const a = attentionFor({ ...base, nextDueDate: "2026-12-30", nextDueConfirmed: true, aiPriority: "URGENTE" }, today);
    expect(a.nivel).toBe("URGENTE");
    expect(a.motivos).toEqual(["Prazo vence em 29 dia(s) (confirmado pelo advogado)", "IA sugeriu prioridade urgente (sujeito a revisão)"]);
    expect(attentionFor({ ...base, nextDueDate: "2026-12-02", aiPriority: "BAIXA" }, today).nivel).toBe("URGENTE");
    expect(attentionFor({ ...base, aiPriority: "valor-inesperado" }, today).nivel).toBe("BAIXA");
  });

  it("ordena por nível, depois prazo mais próximo, depois publicação mais recente", () => {
    const item = (nextDueDate: string | null, aiPriority: string | null, ultimaPublicacao: string | null) => ({ ...attentionFor({ ...base, nextDueDate, aiPriority }, today), ultimaPublicacao });
    const lista = [item(null, "MEDIA", "2026-11-30"), item("2026-12-03", null, null), item("2026-12-02", null, null), item(null, "MEDIA", "2026-11-20"), item(null, null, null)];
    expect(lista.sort(compareAttention).map((x) => [x.nivel, x.diasParaVencer, x.ultimaPublicacao])).toEqual([
      ["URGENTE", 1, null],
      ["URGENTE", 2, null],
      ["MEDIA", null, "2026-11-30"],
      ["MEDIA", null, "2026-11-20"],
      ["BAIXA", null, null],
    ]);
  });
});
