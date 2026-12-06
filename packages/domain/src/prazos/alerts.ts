import { diffDays, toCivilDate } from "./civil-date";
import type { DeadlineReviewStatus, DueDateSource } from "./review";

/**
 * Classificação de vencimentos para o Legal Mission Control (alertas preventivos de 48 h e 3 dias, GLOSSARY).
 * "Dias" aqui são DIAS DE CALENDÁRIO em Brasília: 48 h = até 2 dias corridos antes do vencimento; nunca "24 h por dia útil".
 * Apenas lógica de domínio: nenhum envio, push ou notificação acontece aqui.
 */
export type AlertLevel = "VENCIDO" | "VENCE_HOJE" | "ATE_48H" | "ATE_3_DIAS" | "NORMAL" | "INATIVO";
export type AlertFlag = "AGUARDANDO_REVISAO" | "CONFIRMADO" | "CALENDARIO_DESATUALIZADO" | "AFETADO_POR_NOVA_SUSPENSAO" | "REVISAO_NECESSARIA";
export type AlertEventType = "deadline.overdue" | "deadline.due_today" | "deadline.due_soon" | "deadline.review_required";

export type AlertInput = {
  status: DeadlineReviewStatus;
  /** Vencimento efetivo: `dueDate` (confirmado/corrigido) ou, na falta, o sugerido. */
  effectiveDueDate: string | null;
  dueDateSource: DueDateSource | null;
  calendarVersion: string | null;
  needsReview: boolean;
  needsReviewReason: string | null;
};

export type AlertAssessment = {
  level: AlertLevel;
  daysUntilDue: number | null;
  flags: AlertFlag[];
  events: AlertEventType[];
};

export function assessDeadlineAlert(input: AlertInput, now: string | Date, currentCalendarVersion: string): AlertAssessment {
  const flags: AlertFlag[] = [];
  const events: AlertEventType[] = [];
  if (input.status === "DISMISSED" || input.status === "CANCELLED") return { level: "INATIVO", daysUntilDue: null, flags, events };

  if (input.status === "SUGGESTED" || input.status === "PENDING_REVIEW") flags.push("AGUARDANDO_REVISAO");
  if (input.status === "CONFIRMED" || input.status === "CORRECTED") flags.push("CONFIRMADO");
  // Calendário desatualizado só importa para vencimento calculado pelo sistema; vencimento manual não depende do calendário.
  if (input.dueDateSource !== "HUMAN_MANUAL" && input.calendarVersion !== null && input.calendarVersion !== currentCalendarVersion) flags.push("CALENDARIO_DESATUALIZADO");
  if (input.needsReview) {
    flags.push("REVISAO_NECESSARIA");
    if (input.needsReviewReason === "CALENDAR_UPDATED_RESULT_DIFFERS") flags.push("AFETADO_POR_NOVA_SUSPENSAO");
    events.push("deadline.review_required");
  }

  if (!input.effectiveDueDate) return { level: "NORMAL", daysUntilDue: null, flags, events };
  const days = diffDays(toCivilDate(now), input.effectiveDueDate);
  let level: AlertLevel;
  if (days < 0) {
    level = "VENCIDO";
    events.push("deadline.overdue");
  } else if (days === 0) {
    level = "VENCE_HOJE";
    events.push("deadline.due_today");
  } else if (days <= 2) {
    level = "ATE_48H";
    events.push("deadline.due_soon");
  } else if (days === 3) {
    level = "ATE_3_DIAS";
    events.push("deadline.due_soon");
  } else level = "NORMAL";
  return { level, daysUntilDue: days, flags, events };
}
