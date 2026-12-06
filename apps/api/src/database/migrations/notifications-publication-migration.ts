/**
 * Publicação nova na central de notificações. Migration ADITIVA: só amplia os tipos aceitos em `notifications`; a distribuição
 * continua pela função `notify_fanout` (sem alteração) e o payload continua mínimo (sem teor, partes ou OAB).
 */
export const NOTIFICATIONS_PUBLICATION_MIGRATION_SQL = `
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('deadline.review_required', 'deadline.due_soon', 'deadline.due_today', 'deadline.overdue', 'publication.new'));
`;
