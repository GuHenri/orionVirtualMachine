import type pg from "pg";
import { NOTIFICATION_KINDS } from "../../api/src/modules/notifications/notification-events";

export type OutboxRecord = {
  id: string;
  tenant_id: string;
  event_type: string;
  payload: unknown;
  correlation_id: string | null;
  attempt_count: number;
  status: string;
};

export type OutboxHandler = (client: pg.PoolClient, event: OutboxRecord) => Promise<void>;

export class OutboxHandlerError extends Error {
  readonly code = "OUTBOX_HANDLER_FAILED";
  constructor(message: string) {
    super(message);
    this.name = "OutboxHandlerError";
  }
}

export function createDispatcher(handlers: Record<string, OutboxHandler>): OutboxHandler {
  return async (client, event) => {
    const handler = handlers[event.event_type];
    if (!handler) {
      throw new OutboxHandlerError(`NO_HANDLER:${event.event_type}`);
    }
    await handler(client, event);
  };
}

/** Default SessionHeartbeat effect: durable row in outbox_effects (idempotent per outbox_id). */
export const sessionHeartbeatHandler: OutboxHandler = async (client, event) => {
  const payload = (event.payload ?? {}) as { auditId?: string };
  const effectKey = `SessionHeartbeat:${payload.auditId ?? "unknown"}`;
  await client.query(`SELECT app_private.record_outbox_effect($1, $2, $3)`, [
    event.id,
    event.tenant_id,
    effectKey,
  ]);
};

/**
 * Eventos de prazo e de publicação nova → caixa de entrada (ADR 017). Só SQL dentro do lote do outbox: nenhuma chamada de rede aqui
 * (e-mail e push saem depois, por um laço de entrega próprio). A função é idempotente por (evento, usuário).
 */
export const deadlineNotificationHandler: OutboxHandler = async (client, event) => {
  await client.query(`SELECT app_private.notify_fanout($1, $2, $3, $4::jsonb)`, [
    event.id,
    event.tenant_id,
    event.event_type,
    JSON.stringify(event.payload ?? {}),
  ]);
};

export const defaultDispatcher = createDispatcher({
  SessionHeartbeat: sessionHeartbeatHandler,
  ...Object.fromEntries(NOTIFICATION_KINDS.map((k) => [k, deadlineNotificationHandler])),
});

export async function claimOutbox(
  client: pg.PoolClient,
  workerId: string,
  limit = 10,
  leaseSeconds = 30,
): Promise<OutboxRecord[]> {
  const rows = await client.query<OutboxRecord>(`SELECT * FROM app_private.claim_outbox($1, $2, $3)`, [
    workerId,
    limit,
    leaseSeconds,
  ]);
  return rows.rows;
}

export async function completeOutbox(client: pg.PoolClient, id: string, workerId: string): Promise<void> {
  await client.query(`SELECT app_private.complete_outbox($1, $2)`, [id, workerId]);
}

export async function failOutbox(client: pg.PoolClient, id: string, workerId: string, error: string): Promise<void> {
  await client.query(`SELECT app_private.fail_outbox($1, $2, $3)`, [id, workerId, error]);
}

export type ProcessOnceOptions = {
  dispatcher?: OutboxHandler;
  leaseSeconds?: number;
  limit?: number;
};

/**
 * Claim → dispatch handler (side effect) → complete.
 * Never marks PUBLISHED unless the handler returns successfully.
 */
export async function processOnce(
  pool: pg.Pool,
  workerId: string,
  options: ProcessOnceOptions = {},
): Promise<number> {
  const dispatcher = options.dispatcher ?? defaultDispatcher;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const claimed = await claimOutbox(client, workerId, options.limit ?? 10, options.leaseSeconds ?? 30);
    let completed = 0;
    for (const event of claimed) {
      // SAVEPOINT por evento: um erro SQL no handler aborta só o trecho deste evento. Sem ele, a transação inteira
      // ficaria abortada (25P02), o failOutbox falharia e o ROLLBACK desfaria os eventos já concluídos e a tentativa
      // contada pelo claim, repetindo o mesmo lote para sempre (poison message).
      await client.query("SAVEPOINT outbox_event");
      try {
        await dispatcher(client, event);
        await completeOutbox(client, event.id, workerId);
        await client.query("RELEASE SAVEPOINT outbox_event");
        completed += 1;
      } catch (err) {
        await client.query("ROLLBACK TO SAVEPOINT outbox_event");
        // NUL não é aceito em TEXT pelo Postgres: sem sanitizar, o próprio registro da falha falharia sempre.
        const message = (err instanceof Error ? err.message : "worker_error").replace(/\u0000/g, "").slice(0, 2000);
        try {
          await failOutbox(client, event.id, workerId, message);
          await client.query("RELEASE SAVEPOINT outbox_event");
        } catch {
          // Mesmo o registro da falha deu erro: desfaz só este evento e segue o lote. A tentativa contada pelo claim
          // é preservada e a lease expira, então o evento volta a ser tentado sem prender os demais.
          await client.query("ROLLBACK TO SAVEPOINT outbox_event");
          await client.query("RELEASE SAVEPOINT outbox_event");
        }
      }
    }
    await client.query("COMMIT");
    return completed;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
