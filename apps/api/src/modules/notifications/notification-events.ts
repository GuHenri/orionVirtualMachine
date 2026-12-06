/**
 * Contrato dos eventos de prazo que viram notificação (ADR 017). O payload é MÍNIMO: nunca leva teor de publicação,
 * partes, OAB, fundamento da decisão ou saída de IA. O número do processo só vai quando o processo é comprovadamente
 * público (sigilo fail-closed, ADR 016); caso contrário `processRef` é `null`.
 */
export const DEADLINE_NOTIFICATION_KINDS = ["deadline.review_required", "deadline.due_soon", "deadline.due_today", "deadline.overdue"] as const;
export type DeadlineNotificationKind = (typeof DEADLINE_NOTIFICATION_KINDS)[number];

/** Tudo o que vira notificação: eventos de prazo e publicação nova detectada pelo monitoramento (ADR 018). */
export const NOTIFICATION_KINDS = [...DEADLINE_NOTIFICATION_KINDS, "publication.new"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Publicação nova: mesmo payload mínimo, sem prazo e sem teor. */
export type PublicationNotificationPayload = { deadlineId: null; level: null; dueDate: null; processRef: string | null; audienceUserIds: string[] };

export type DeadlineNotificationPayload = {
  deadlineId: string;
  /** Nível de alerta de `assessDeadlineAlert` (ex.: ATE_48H) ou `null` para revisão pendente. */
  level: string | null;
  dueDate: string | null;
  processRef: string | null;
  /**
   * Destinatários preferenciais (vínculo de representação). Vazio = todos do escritório com `deadline:confirm`.
   * Mesmo quando informados, a distribuição só alcança quem AINDA tem `deadline:confirm` no momento do envio.
   */
  audienceUserIds: string[];
};

export const isDeadlineNotificationKind = (v: string): v is DeadlineNotificationKind => (DEADLINE_NOTIFICATION_KINDS as readonly string[]).includes(v);
