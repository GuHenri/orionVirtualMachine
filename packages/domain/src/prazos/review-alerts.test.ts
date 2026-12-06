import { describe, expect, it } from "vitest";
import { DomainError } from "../errors";
import { assessDeadlineAlert, type AlertInput } from "./alerts";
import { assertHumanReviewer, assertReviewTransition, canConfirmSystemCalculation, decideAutomaticRecalculation, REVIEW_TRANSITIONS, DEADLINE_REVIEW_STATUSES } from "./review";

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as DomainError).code;
  }
  return "NO_ERROR";
};

describe("transições de revisão", () => {
  it("permite os caminhos de revisão previstos", () => {
    for (const [a, b] of [["SUGGESTED", "PENDING_REVIEW"], ["PENDING_REVIEW", "CONFIRMED"], ["SUGGESTED", "CORRECTED"], ["CONFIRMED", "CORRECTED"], ["CORRECTED", "CORRECTED"], ["PENDING_REVIEW", "DISMISSED"], ["CONFIRMED", "CANCELLED"]] as const) {
      expect(() => assertReviewTransition(a, b), `${a}→${b}`).not.toThrow();
    }
  });

  it("bloqueia ressurreição e volta de estados finais, e confirmado não vira sugerido", () => {
    for (const [a, b] of [["DISMISSED", "CONFIRMED"], ["CANCELLED", "PENDING_REVIEW"], ["CONFIRMED", "SUGGESTED"], ["CONFIRMED", "DISMISSED"], ["CORRECTED", "PENDING_REVIEW"]] as const) {
      expect(codeOf(() => assertReviewTransition(a, b)), `${a}→${b}`).toBe("INVALID_TRANSITION");
    }
  });

  it("todo estado está declarado na tabela de transições", () => {
    expect(Object.keys(REVIEW_TRANSITIONS).sort()).toEqual([...DEADLINE_REVIEW_STATUSES].sort());
  });

  it("IA e sistema não confirmam, corrigem nem descartam", () => {
    expect(codeOf(() => assertHumanReviewer("ai"))).toBe("AI_CANNOT_CONFIRM_DEADLINE");
    expect(codeOf(() => assertHumanReviewer("system"))).toBe("AI_CANNOT_CONFIRM_DEADLINE");
    expect(() => assertHumanReviewer("human")).not.toThrow();
  });
});

describe("confirmação do cálculo do sistema", () => {
  it("só cálculo SUGGESTED com vencimento pode ser confirmado como validado pelo sistema", () => {
    expect(canConfirmSystemCalculation({ validationStatus: "SUGGESTED", suggestedDueDate: "2026-02-10" })).toEqual({ ok: true });
    for (const v of ["REQUIRES_REVIEW", "UNSUPPORTED_RULE", "CALENDAR_GAP"] as const) {
      expect(canConfirmSystemCalculation({ validationStatus: v, suggestedDueDate: "2026-02-10" })).toEqual({ ok: false, reason: `CALCULO_${v}` });
    }
    expect(canConfirmSystemCalculation({ validationStatus: "SUGGESTED", suggestedDueDate: null }).ok).toBe(false);
    expect(canConfirmSystemCalculation(null)).toEqual({ ok: false, reason: "SEM_CALCULO" });
  });
});

describe("recálculo automático nunca sobrescreve prazo confirmado", () => {
  const base = { suggestedDueDate: "2026-02-10", calendarVersion: "v1", dueDate: "2026-02-10" };
  it("confirmado/corrigido: nova data do sistema só gera indicação de revisão", () => {
    expect(decideAutomaticRecalculation({ ...base, status: "CONFIRMED" }, { suggestedDueDate: "2026-02-11", calendarVersion: "v2" })).toEqual({ action: "FLAG_REVIEW", reason: "CALENDAR_UPDATED_RESULT_DIFFERS" });
    expect(decideAutomaticRecalculation({ ...base, status: "CORRECTED" }, { suggestedDueDate: "2026-02-11", calendarVersion: "v1" })).toEqual({ action: "FLAG_REVIEW", reason: "NEW_CALCULATION_DIFFERS" });
  });
  it("mesmo resultado, ou igual ao vencimento adotado, não faz nada", () => {
    expect(decideAutomaticRecalculation({ ...base, status: "CONFIRMED" }, { suggestedDueDate: "2026-02-10", calendarVersion: "v2" })).toEqual({ action: "NOOP" });
    expect(decideAutomaticRecalculation({ ...base, status: "CORRECTED", dueDate: "2026-02-12" }, { suggestedDueDate: "2026-02-12", calendarVersion: "v1" })).toEqual({ action: "NOOP" });
  });
  it("sugerido/pendente: substitui a sugestão; descartado/cancelado: ignora", () => {
    expect(decideAutomaticRecalculation({ ...base, status: "SUGGESTED", dueDate: null }, { suggestedDueDate: "2026-02-11", calendarVersion: "v2" })).toEqual({ action: "REPLACE_SUGGESTION" });
    expect(decideAutomaticRecalculation({ ...base, status: "PENDING_REVIEW", dueDate: null }, { suggestedDueDate: "2026-02-11", calendarVersion: "v2" })).toEqual({ action: "REPLACE_SUGGESTION" });
    expect(decideAutomaticRecalculation({ ...base, status: "DISMISSED" }, { suggestedDueDate: "2026-03-01", calendarVersion: "v2" })).toEqual({ action: "NOOP" });
  });
});

describe("alertas de vencimento (datas civis de Brasília)", () => {
  const input = (over: Partial<AlertInput> = {}): AlertInput => ({ status: "CONFIRMED", effectiveDueDate: "2026-02-10", dueDateSource: "SYSTEM_CALCULATED", calendarVersion: "v1", needsReview: false, needsReviewReason: null, ...over });

  it.each([
    ["2026-02-11", "VENCIDO", -1],
    ["2026-02-10", "VENCE_HOJE", 0],
    ["2026-02-09", "ATE_48H", 1],
    ["2026-02-08", "ATE_48H", 2],
    ["2026-02-07", "ATE_3_DIAS", 3],
    ["2026-02-06", "NORMAL", 4],
  ])("hoje=%s → %s", (today, level, days) => {
    expect(assessDeadlineAlert(input(), today, "v1")).toMatchObject({ level, daysUntilDue: days });
  });

  it("usa a data de Brasília, não UTC: 23h de 09/02 em Brasília ainda é 'ATE_48H', não 'VENCE_HOJE'", () => {
    expect(assessDeadlineAlert(input(), "2026-02-10T02:00:00Z", "v1").level).toBe("ATE_48H"); // 23:00 de 09/02 em Brasília
    expect(assessDeadlineAlert(input(), "2026-02-10T03:00:00Z", "v1").level).toBe("VENCE_HOJE");
  });

  it("cruza mudança de ano em dias de calendário", () => {
    expect(assessDeadlineAlert(input({ effectiveDueDate: "2027-01-02" }), "2026-12-30", "v1")).toMatchObject({ level: "ATE_3_DIAS", daysUntilDue: 3 });
  });

  it("sinaliza revisão pendente, confirmado, calendário desatualizado e nova suspensão, e emite eventos", () => {
    const a = assessDeadlineAlert(input({ status: "PENDING_REVIEW", calendarVersion: "v0" }), "2026-02-09", "v1");
    expect(a.flags).toEqual(["AGUARDANDO_REVISAO", "CALENDARIO_DESATUALIZADO"]);
    const b = assessDeadlineAlert(input({ needsReview: true, needsReviewReason: "CALENDAR_UPDATED_RESULT_DIFFERS" }), "2026-02-09", "v1");
    expect(b.flags).toEqual(["CONFIRMADO", "REVISAO_NECESSARIA", "AFETADO_POR_NOVA_SUSPENSAO"]);
    expect(b.events).toEqual(["deadline.review_required", "deadline.due_soon"]);
  });

  it("vencimento manual do advogado não fica 'desatualizado' por mudança de calendário", () => {
    expect(assessDeadlineAlert(input({ dueDateSource: "HUMAN_MANUAL", status: "CORRECTED", calendarVersion: "v0" }), "2026-02-09", "v1").flags).toEqual(["CONFIRMADO"]);
  });

  it("descartado e cancelado não geram alerta", () => {
    expect(assessDeadlineAlert(input({ status: "DISMISSED" }), "2026-02-11", "v1")).toEqual({ level: "INATIVO", daysUntilDue: null, flags: [], events: [] });
    expect(assessDeadlineAlert(input({ status: "CANCELLED" }), "2026-02-11", "v1").level).toBe("INATIVO");
  });
});
