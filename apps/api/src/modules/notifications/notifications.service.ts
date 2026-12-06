import { NotFoundException } from "@nestjs/common";
import { maskProcessNumber, type Principal } from "@juridico-ia/security";
import type pg from "pg";
import { withTenantTx } from "../../database/pool";
import type { NotificationKind } from "./notification-events";

/**
 * Caixa de entrada do usuário (ADR 017). Lê e marca como lida APENAS as notificações do próprio usuário, no tenant da
 * sessão (RLS por tenant + filtro por usuário). Não cria notificações: isso é do worker (`notify_fanout`).
 */
const TITLES: Record<NotificationKind, string> = {
  "publication.new": "Nova publicação no DJEN",
  "deadline.review_required": "Novo prazo aguardando sua revisão",
  "deadline.due_soon": "Prazo se aproximando do vencimento",
  "deadline.due_today": "Prazo vence hoje",
  "deadline.overdue": "Prazo vencido",
};

type Row = { id: string; kind: NotificationKind; deadline_id: string | null; level: string | null; process_ref: string | null; due_date: string | null; created_at: Date; read_at: Date | null };

export type NotificationView = {
  id: string;
  tipo: NotificationKind;
  titulo: string;
  prazoId: string | null;
  nivel: string | null;
  /** `null` quando o processo não é comprovadamente público (sigilo fail-closed). */
  processo: string | null;
  vencimento: string | null;
  criadaEm: string;
  lidaEm: string | null;
};

const toView = (r: Row): NotificationView => ({
  id: r.id,
  tipo: r.kind,
  titulo: TITLES[r.kind] ?? "Notificação",
  prazoId: r.deadline_id,
  nivel: r.level,
  // Mesma máscara da tela de Prazos: a caixa de entrada nunca exibe o número completo do processo.
  processo: r.process_ref ? maskProcessNumber(r.process_ref) : null,
  vencimento: r.due_date,
  criadaEm: r.created_at.toISOString(),
  lidaEm: r.read_at ? r.read_at.toISOString() : null,
});

export class NotificationsService {
  constructor(private readonly pool: pg.Pool) {}

  async list(principal: Principal, opts: { onlyUnread: boolean; limit: number }): Promise<{ itens: NotificationView[]; naoLidas: number }> {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const rows = await client.query<Row>(
        `SELECT id, kind, deadline_id, level, process_ref, due_date::text AS due_date, created_at, read_at
           FROM notifications
          WHERE tenant_id = $1 AND user_id = $2 AND ($3::boolean = false OR read_at IS NULL)
          ORDER BY created_at DESC, id
          LIMIT $4`,
        [principal.tenantId, principal.userId, opts.onlyUnread, opts.limit],
      );
      return { itens: rows.rows.map(toView), naoLidas: await this.unread(client, principal) };
    });
  }

  async count(principal: Principal): Promise<{ naoLidas: number }> {
    return withTenantTx(this.pool, principal.tenantId, async (client) => ({ naoLidas: await this.unread(client, principal) }));
  }

  /** Idempotente: marcar de novo mantém a data da primeira leitura. Notificação de outro usuário/tenant = 404. */
  async markRead(principal: Principal, id: string): Promise<{ naoLidas: number }> {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const r = await client.query(
        `UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND tenant_id = $2 AND user_id = $3 RETURNING id`,
        [id, principal.tenantId, principal.userId],
      );
      if (r.rowCount === 0) throw new NotFoundException({ code: "NOT_FOUND", message: "Notificação não encontrada" });
      return { naoLidas: await this.unread(client, principal) };
    });
  }

  async markAllRead(principal: Principal): Promise<{ naoLidas: number }> {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      await client.query(`UPDATE notifications SET read_at = now() WHERE tenant_id = $1 AND user_id = $2 AND read_at IS NULL`, [principal.tenantId, principal.userId]);
      return { naoLidas: 0 };
    });
  }

  private async unread(client: pg.PoolClient, principal: Principal): Promise<number> {
    const r = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE tenant_id = $1 AND user_id = $2 AND read_at IS NULL`, [principal.tenantId, principal.userId]);
    return r.rows[0]?.n ?? 0;
  }
}
