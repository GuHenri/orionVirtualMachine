import { DomainError } from "../errors";
import type { ActorKind } from "../invariants";
import type { CalculationResult } from "./engine";

/**
 * Estados de revisão do módulo de prazos (enum próprio; NÃO substitui `DEADLINE_STATES` do catálogo, ver D-012).
 * Mapeamento aproximado ao catálogo legado: SUGGESTED≈PROPOSED, PENDING_REVIEW≈VERIFICATION_REQUIRED, CONFIRMED≈CONFIRMED,
 * CANCELLED≈CANCELLED. CORRECTED e DISMISSED não têm equivalente legado.
 */
export const DEADLINE_REVIEW_STATUSES = ["SUGGESTED", "PENDING_REVIEW", "CONFIRMED", "CORRECTED", "DISMISSED", "CANCELLED"] as const;
export type DeadlineReviewStatus = (typeof DEADLINE_REVIEW_STATUSES)[number];

/** `SYSTEM_CALCULATED`: vencimento do motor, confirmado por humano. `HUMAN_MANUAL`: vencimento informado pelo advogado. */
export type DueDateSource = "SYSTEM_CALCULATED" | "HUMAN_MANUAL";

export const REVIEW_TRANSITIONS: Record<DeadlineReviewStatus, readonly DeadlineReviewStatus[]> = {
  SUGGESTED: ["PENDING_REVIEW", "CONFIRMED", "CORRECTED", "DISMISSED", "CANCELLED"],
  PENDING_REVIEW: ["CONFIRMED", "CORRECTED", "DISMISSED", "CANCELLED"],
  CONFIRMED: ["CORRECTED", "CANCELLED"],
  CORRECTED: ["CORRECTED", "CANCELLED"],
  DISMISSED: [],
  CANCELLED: [],
};

export function assertReviewTransition(from: DeadlineReviewStatus, to: DeadlineReviewStatus): void {
  if (!REVIEW_TRANSITIONS[from].includes(to)) throw new DomainError("INVALID_TRANSITION", `prazo: ${from} → ${to} não é permitido`);
}

/** Confirmar, corrigir e descartar são atos HUMANOS (RF06/RNF06; INV-AI-DEADLINE): IA e sistema nunca os executam. */
export function assertHumanReviewer(actor: ActorKind): void {
  if (actor !== "human") throw new DomainError("AI_CANNOT_CONFIRM_DEADLINE", "somente humano confirma, corrige ou descarta prazo");
}

export function isFinalizedByHuman(status: DeadlineReviewStatus): boolean {
  return status === "CONFIRMED" || status === "CORRECTED";
}

/**
 * Confirmação do cálculo do sistema exige cálculo sem pendência (`SUGGESTED`). Calendário `UNVERIFIED`, lacuna, regra
 * fora do escopo ou revisão pendente bloqueiam a confirmação do CÁLCULO; o advogado ainda pode registrar manualmente um
 * vencimento (correção/registro manual), que fica marcado como `HUMAN_MANUAL` e nunca como validado pelo sistema.
 */
export function canConfirmSystemCalculation(calc: Pick<CalculationResult, "validationStatus" | "suggestedDueDate"> | null): { ok: boolean; reason?: string } {
  if (!calc) return { ok: false, reason: "SEM_CALCULO" };
  if (calc.validationStatus !== "SUGGESTED" || !calc.suggestedDueDate) return { ok: false, reason: `CALCULO_${calc.validationStatus}` };
  return { ok: true };
}

export type ExistingDeadlineState = { status: DeadlineReviewStatus; suggestedDueDate: string | null; calendarVersion: string | null; dueDate: string | null };
export type RecalculationDecision =
  | { action: "REPLACE_SUGGESTION" }
  | { action: "FLAG_REVIEW"; reason: "NEW_CALCULATION_DIFFERS" | "CALENDAR_UPDATED_RESULT_DIFFERS" }
  | { action: "NOOP" };

/**
 * Regra de não-sobrescrita: um novo cálculo (nova publicação, calendário atualizado, nova versão do motor) NUNCA altera
 * `dueDate` de prazo confirmado/corrigido; apenas marca `needsReview` quando o resultado do sistema mudou.
 */
export function decideAutomaticRecalculation(existing: ExistingDeadlineState, next: Pick<CalculationResult, "suggestedDueDate" | "calendarVersion">): RecalculationDecision {
  if (existing.status === "DISMISSED" || existing.status === "CANCELLED") return { action: "NOOP" };
  if (isFinalizedByHuman(existing.status)) {
    const differs = next.suggestedDueDate !== existing.suggestedDueDate && next.suggestedDueDate !== existing.dueDate;
    if (!differs) return { action: "NOOP" };
    return { action: "FLAG_REVIEW", reason: next.calendarVersion !== existing.calendarVersion ? "CALENDAR_UPDATED_RESULT_DIFFERS" : "NEW_CALCULATION_DIFFERS" };
  }
  return { action: "REPLACE_SUGGESTION" };
}
