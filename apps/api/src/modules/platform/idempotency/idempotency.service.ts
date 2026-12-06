import { createHash } from "node:crypto";
import type pg from "pg";
import { structuredLog } from "@juridico-ia/observability";
import { withTenantTx } from "../../../database/pool";

export class IdempotencyConflictError extends Error {
  readonly code = "IDEMPOTENCY_CONFLICT";
  constructor() {
    super("Idempotency key reused with a different payload");
    this.name = "IdempotencyConflictError";
  }
}

/** Mesma chave e mesmo corpo enquanto o primeiro pedido ainda executa (ou ficou órfão): 409, nunca reexecuta. */
export class IdempotencyInProgressError extends Error {
  readonly code: "IDEMPOTENCY_IN_PROGRESS" | "IDEMPOTENCY_RACE";
  constructor(code: "IDEMPOTENCY_IN_PROGRESS" | "IDEMPOTENCY_RACE" = "IDEMPOTENCY_IN_PROGRESS") {
    super(code);
    this.code = code;
    this.name = "IdempotencyInProgressError";
  }
}

export function canonicalHash(method: string, route: string, payload: unknown): string {
  return createHash("sha256")
    .update(method.toUpperCase())
    .update("\n")
    .update(route)
    .update("\n")
    .update(JSON.stringify(payload ?? null))
    .digest("hex");
}

export async function beginIdempotent<T>(
  client: pg.PoolClient,
  input: {
    tenantId: string;
    operation: string;
    key: string;
    requestHash: string;
    run: () => Promise<{ status: number; body: T }>;
  },
): Promise<{ status: number; body: T; replay: boolean }> {
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO idempotency_keys (tenant_id, key, operation, request_hash, status)
     VALUES ($1,$2,$3,$4,'IN_PROGRESS')
     ON CONFLICT (tenant_id, operation, key) DO NOTHING
     RETURNING id`,
    [input.tenantId, input.key, input.operation, input.requestHash],
  );
  if ((inserted.rowCount ?? 0) > 0) {
    const result = await input.run();
    await client.query(
      `UPDATE idempotency_keys
       SET status = 'COMPLETED', response_status = $2, response_body = $3, updated_at = now()
       WHERE tenant_id = $1 AND operation = $4 AND key = $5`,
      [input.tenantId, result.status, JSON.stringify(result.body), input.operation, input.key],
    );
    return { ...result, replay: false };
  }
  const existing = await client.query<{
    request_hash: string;
    status: string;
    response_status: number | null;
    response_body: T;
  }>(
    `SELECT request_hash, status, response_status, response_body
     FROM idempotency_keys
     WHERE tenant_id = $1 AND operation = $2 AND key = $3
     FOR UPDATE`,
    [input.tenantId, input.operation, input.key],
  );
  const row = existing.rows[0];
  if (!row) {
    throw new IdempotencyInProgressError("IDEMPOTENCY_RACE");
  }
  if (row.request_hash !== input.requestHash) {
    throw new IdempotencyConflictError();
  }
  if (row.status !== "COMPLETED" || row.response_status == null) {
    throw new IdempotencyInProgressError("IDEMPOTENCY_IN_PROGRESS");
  }
  return { status: row.response_status, body: row.response_body, replay: true };
}

/**
 * Idempotência para operações que abrem as PRÓPRIAS transações (serviços) ou chamam provedores externos. Diferente de
 * `beginIdempotent`, que roda tudo numa transação recebida, aqui nenhuma conexão fica presa enquanto `run()` executa:
 *  1. transação curta reserva a chave (`IN_PROGRESS`, commit imediato) ou devolve o replay/conflito;
 *  2. `run()` executa fora de qualquer transação desta função (o serviço usa uma conexão por vez);
 *  3. transação curta grava a resposta (`COMPLETED`). Se `run()` falhar, a reserva é liberada para permitir nova tentativa.
 * Um pedido repetido enquanto o primeiro executa recebe `IDEMPOTENCY_IN_PROGRESS` (409) em vez de reexecutar a mutação.
 * Se o processo morrer entre 2 e 3, a chave fica `IN_PROGRESS`: o pedido repetido é recusado (409) em vez de duplicar
 * a mutação; o cliente usa uma chave nova depois de conferir o estado.
 */
export async function runIdempotent<T>(
  pool: pg.Pool,
  input: {
    tenantId: string;
    operation: string;
    key: string;
    requestHash: string;
    run: () => Promise<{ status: number; body: T }>;
  },
): Promise<{ status: number; body: T; replay: boolean }> {
  const { tenantId, operation, key, requestHash } = input;
  const reserved = await withTenantTx(pool, tenantId, async (client) => {
    const inserted = await client.query(
      `INSERT INTO idempotency_keys (tenant_id, key, operation, request_hash, status)
       VALUES ($1,$2,$3,$4,'IN_PROGRESS')
       ON CONFLICT (tenant_id, operation, key) DO NOTHING
       RETURNING id`,
      [tenantId, key, operation, requestHash],
    );
    if ((inserted.rowCount ?? 0) > 0) return null;
    const existing = await client.query<{ request_hash: string; status: string; response_status: number | null; response_body: T }>(
      `SELECT request_hash, status, response_status, response_body
       FROM idempotency_keys
       WHERE tenant_id = $1 AND operation = $2 AND key = $3`,
      [tenantId, operation, key],
    );
    const row = existing.rows[0];
    if (!row) throw new IdempotencyInProgressError("IDEMPOTENCY_RACE");
    if (row.request_hash !== requestHash) throw new IdempotencyConflictError();
    if (row.status !== "COMPLETED" || row.response_status == null) throw new IdempotencyInProgressError("IDEMPOTENCY_IN_PROGRESS");
    return { status: row.response_status, body: row.response_body, replay: true };
  });
  if (reserved) return reserved;

  let result: { status: number; body: T };
  try {
    result = await input.run();
  } catch (err) {
    try {
      await withTenantTx(pool, tenantId, (client) =>
        client.query(`DELETE FROM idempotency_keys WHERE tenant_id = $1 AND operation = $2 AND key = $3 AND status = 'IN_PROGRESS'`, [tenantId, operation, key]),
      );
    } catch {
      /* a falha original prevalece; a reserva órfã só bloqueia a mesma chave (409), nunca duplica a mutação */
    }
    throw err;
  }
  try {
    await withTenantTx(pool, tenantId, (client) =>
      client.query(
        `UPDATE idempotency_keys
         SET status = 'COMPLETED', response_status = $2, response_body = $3, updated_at = now()
         WHERE tenant_id = $1 AND operation = $4 AND key = $5`,
        [tenantId, result.status, JSON.stringify(result.body), operation, key],
      ),
    );
  } catch (err) {
    // A mutação já foi gravada; a chave fica IN_PROGRESS (retry recebe 409, nunca duplica). Registro para conciliação.
    structuredLog("error", "idempotency.complete_failed", { operation });
    throw err;
  }
  return { ...result, replay: false };
}
