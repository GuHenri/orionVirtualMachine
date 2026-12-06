/** Espelho da resposta de `GET /v1/notificacoes` (ADR 017). Sem teor, partes ou OAB. */
export type NotificacaoView = {
  id: string;
  tipo: "publication.new" | "deadline.review_required" | "deadline.due_soon" | "deadline.due_today" | "deadline.overdue";
  titulo: string;
  prazoId: string | null;
  nivel: string | null;
  /** `null` = processo sob sigilo ou não verificado: o número não é exibido. */
  processo: string | null;
  vencimento: string | null;
  criadaEm: string;
  lidaEm: string | null;
};

export type CaixaDeEntrada = { itens: NotificacaoView[]; naoLidas: number };
