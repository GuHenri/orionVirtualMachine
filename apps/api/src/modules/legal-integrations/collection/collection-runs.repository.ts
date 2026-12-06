import { createHash } from "node:crypto";
import type pg from "pg";
import { getCorrelationId } from "@juridico-ia/observability";
import { z } from "zod";
import { withTenantTx } from "../../../database/pool";
import { insertAudit } from "../../platform/audit/audit.repository";
import { summarizeRun } from "./collection-policy";
import type { CollectionQuery } from "./collection.ports";
import { ITEM_STATUSES, type ItemStatus, type RunStatus } from "./collection.types";

export const startRunSchema = z.object({
  numeroOab: z.string().trim().regex(/^\d{1,7}[A-Za-z]?$/, "OAB deve ter até 7 dígitos (sufixo de letra opcional)"),
  ufOab: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "UF deve ter 2 letras"),
  modo: z.enum(["FULL", "INCREMENTAL"]).default("FULL"),
  itensPorPagina: z.union([z.literal(5), z.literal(100)]).default(100),
});
export type StartRunInput = z.infer<typeof startRunSchema>;

export const listItemsSchema = z.object({
  status: z.enum(ITEM_STATUSES).optional(),
  pagina: z.coerce.number().int().min(1).max(10_000).default(1),
  limite: z.coerce.number().int().min(1).max(100).default(50),
});

export type RunView = {
  id: string;
  status: RunStatus;
  modo: "FULL" | "INCREMENTAL";
  origem: "HUMAN" | "SYSTEM";
  criadaEm: string;
  iniciadaEm: string | null;
  finalizadaEm: string | null;
  descobertaConcluida: boolean;
  pausa: { motivo: string | null; retomaEm: string | null } | null;
  descoberta: { paginasConsultadas: number; totalNaFonte: number | null; totalTruncado: boolean; descartados: number };
  progresso: { total: number; contagens: Record<ItemStatus, number>; abertos: number; completa: boolean };
};

export type ItemView = {
  numeroProcesso: string;
  status: ItemStatus;
  tentativas: number;
  motivo: string | null;
  anomalia: string | null;
  proximaTentativaEm: string | null;
  resultado: { qualidade: string; movimentos: number; coletadoEm: string | null; atualizadoNaFonteEm: string | null } | null;
};

type RunRow = {
  id: string; status: RunStatus; mode: "FULL" | "INCREMENTAL"; origin: "HUMAN" | "SYSTEM";
  created_at: Date; started_at: Date | null; finished_at: Date | null; discovery_done: boolean;
  pause_reason: string | null; next_attempt_at: Date | null;
  discovery_state: { paginasConsultadas?: number; totalNaFonte?: number | null; totalTruncado?: boolean; descartados?: number };
  counts: Record<string, number> | null; retry_scheduled: number;
};

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/** A consulta ativa é única por tenant, mas o banco guarda só o hash (a OAB fica no JSON da execução, sob RLS). */
export function queryFingerprint(tenantId: string, numeroOab: string, ufOab: string): string {
  return createHash("sha256").update(`${tenantId}|${ufOab.toUpperCase()}|${numeroOab.toUpperCase()}`).digest("hex");
}

export function toRunView(r: RunRow): RunView {
  const counts = Object.fromEntries(ITEM_STATUSES.map((s) => [s, Number(r.counts?.[s] ?? 0)])) as Record<ItemStatus, number>;
  const items = ITEM_STATUSES.flatMap((s) =>
    Array.from({ length: counts[s] }, (_, i) => ({ status: s, retryScheduled: s === "INCOMPLETE" && i < r.retry_scheduled })),
  );
  const summary = summarizeRun(items);
  const paused = r.status === "PAUSED";
  return {
    id: r.id,
    status: r.status,
    modo: r.mode,
    origem: r.origin,
    criadaEm: r.created_at.toISOString(),
    iniciadaEm: iso(r.started_at),
    finalizadaEm: iso(r.finished_at),
    descobertaConcluida: r.discovery_done,
    pausa: paused ? { motivo: r.pause_reason, retomaEm: iso(r.next_attempt_at) } : null,
    descoberta: {
      paginasConsultadas: r.discovery_state.paginasConsultadas ?? 0,
      totalNaFonte: r.discovery_state.totalNaFonte ?? null,
      totalTruncado: r.discovery_state.totalTruncado ?? false,
      descartados: r.discovery_state.descartados ?? 0,
    },
    progresso: {
      total: summary.total,
      contagens: counts,
      abertos: counts.PENDING + counts.RUNNING + Math.min(counts.INCOMPLETE, r.retry_scheduled),
      completa: r.discovery_done && summary.status !== "RUNNING",
    },
  };
}

const RUN_SELECT = `
  SELECT r.id, r.status, r.mode, r.origin, r.created_at, r.started_at, r.finished_at, r.discovery_done,
         r.pause_reason, r.next_attempt_at, r.discovery_state,
         (SELECT jsonb_object_agg(s.status, s.n) FROM (SELECT i.status, count(*)::int AS n FROM collection_items i WHERE i.run_id = r.id GROUP BY i.status) s) AS counts,
         (SELECT count(*)::int FROM collection_items i WHERE i.run_id = r.id AND i.status = 'INCOMPLETE' AND i.next_attempt_at IS NOT NULL) AS retry_scheduled
  FROM collection_runs r`;

/**
 * Lado da API (role `juridico_app`, sempre sob RLS): cria execuções, consulta o andamento e retoma pausadas.
 * Nunca expõe a consulta (OAB) nem o conteúdo do snapshot; o tenant vem da sessão, nunca do corpo.
 */
export class CollectionRunsRepository {
  constructor(
    private readonly pool: pg.Pool,
    private readonly overlapDays = 7,
  ) {}

  async start(principal: { tenantId: string; userId: string }, input: StartRunInput): Promise<{ run: RunView; reused: boolean }> {
    const fingerprint = queryFingerprint(principal.tenantId, input.numeroOab, input.ufOab);
    try {
      const run = await withTenantTx(this.pool, principal.tenantId, async (client) => {
        const query: CollectionQuery = { numeroOab: input.numeroOab, ufOab: input.ufOab, itensPorPagina: input.itensPorPagina };
        if (input.modo === "INCREMENTAL") {
          const last = await client.query<{ at: Date | null }>(
            `SELECT max(created_at) AS at FROM collection_runs WHERE query_fingerprint = $1 AND status IN ('COMPLETED','COMPLETED_WITH_GAPS')`,
            [fingerprint],
          );
          const at = last.rows[0]?.at;
          if (at) query.dataInicio = new Date(at.getTime() - this.overlapDays * 86_400_000).toISOString().slice(0, 10);
        }
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO collection_runs (tenant_id, requested_by, origin, mode, query, query_fingerprint, correlation_id)
           VALUES ($1, $2, 'HUMAN', $3, $4::jsonb, $5, $6) RETURNING id`,
          [principal.tenantId, principal.userId, input.modo, JSON.stringify(query), fingerprint, getCorrelationId() ?? null],
        );
        const id = inserted.rows[0]!.id;
        await insertAudit(client, {
          tenantId: principal.tenantId,
          actorUserId: principal.userId,
          action: "collection.run.requested",
          entity: "collection_run",
          entityId: id,
          result: "SUCCESS",
          origin: "api",
          metadata: { mode: input.modo, itensPorPagina: input.itensPorPagina },
        });
        return (await this.loadRun(client, id))!;
      });
      return { run, reused: false };
    } catch (err) {
      if ((err as { code?: string }).code !== "23505") throw err;
      const existing = await withTenantTx(this.pool, principal.tenantId, async (client) => {
        const row = await client.query<{ id: string }>(
          `SELECT id FROM collection_runs WHERE query_fingerprint = $1 AND status IN ('QUEUED','RUNNING','PAUSED') ORDER BY created_at DESC LIMIT 1`,
          [fingerprint],
        );
        return row.rows[0] ? this.loadRun(client, row.rows[0].id) : null;
      });
      if (!existing) throw err;
      return { run: existing, reused: true };
    }
  }

  async get(tenantId: string, runId: string): Promise<RunView | null> {
    return withTenantTx(this.pool, tenantId, (client) => this.loadRun(client, runId));
  }

  async items(
    tenantId: string,
    runId: string,
    f: { status?: ItemStatus; pagina: number; limite: number },
  ): Promise<{ total: number; pagina: number; limite: number; itens: ItemView[] } | null> {
    return withTenantTx(this.pool, tenantId, async (client) => {
      if (!(await this.loadRun(client, runId))) return null;
      const total = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM collection_items WHERE run_id = $1 AND ($2::text IS NULL OR status = $2)`,
        [runId, f.status ?? null],
      );
      const rows = await client.query<{
        process_number: string; status: ItemStatus; attempts: number; last_reason: string | null; anomaly: string | null;
        next_attempt_at: Date | null; q: string | null; mv: number | null; collected_at: Date | null; src: string | null;
      }>(
        `SELECT i.process_number, i.status, i.attempts, i.last_reason, i.anomaly, i.next_attempt_at,
                t.datajud_quality AS q, t.movement_count AS mv, t.collected_at, t.source_updated_at AS src
         FROM collection_items i
         LEFT JOIN tracked_processes t ON t.tenant_id = i.tenant_id AND t.process_number = i.process_number
         WHERE i.run_id = $1 AND ($2::text IS NULL OR i.status = $2)
         ORDER BY i.process_number
         LIMIT $3 OFFSET $4`,
        [runId, f.status ?? null, f.limite, (f.pagina - 1) * f.limite],
      );
      return {
        total: total.rows[0]!.n,
        pagina: f.pagina,
        limite: f.limite,
        itens: rows.rows.map((r) => ({
          numeroProcesso: r.process_number,
          status: r.status,
          tentativas: r.attempts,
          motivo: r.last_reason,
          anomalia: r.anomaly,
          proximaTentativaEm: r.status === "INCOMPLETE" ? iso(r.next_attempt_at) : null,
          resultado: r.q && r.q !== "NONE" ? { qualidade: r.q, movimentos: r.mv ?? 0, coletadoEm: iso(r.collected_at), atualizadoNaFonteEm: r.src } : null,
        })),
      };
    });
  }

  /** Só retoma execução PAUSED (credencial renovada, por exemplo). Lacunas de uma execução encerrada pedem nova coleta incremental. */
  async resume(principal: { tenantId: string; userId: string }, runId: string): Promise<{ run: RunView } | "NOT_FOUND" | "NOT_RESUMABLE"> {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const found = await client.query<{ status: RunStatus; discovery_done: boolean }>(`SELECT status, discovery_done FROM collection_runs WHERE id = $1 FOR UPDATE`, [runId]);
      const row = found.rows[0];
      if (!row) return "NOT_FOUND" as const;
      if (row.status !== "PAUSED") return "NOT_RESUMABLE" as const;
      await client.query(
        `UPDATE collection_runs SET status = $2, pause_reason = NULL, next_attempt_at = NULL, updated_at = now() WHERE id = $1`,
        [runId, row.discovery_done ? "RUNNING" : "QUEUED"],
      );
      await insertAudit(client, {
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "collection.run.resumed",
        entity: "collection_run",
        entityId: runId,
        result: "SUCCESS",
        origin: "api",
      });
      return { run: (await this.loadRun(client, runId))! };
    });
  }

  private async loadRun(client: pg.PoolClient, runId: string): Promise<RunView | null> {
    const r = await client.query<RunRow>(`${RUN_SELECT} WHERE r.id = $1`, [runId]);
    return r.rows[0] ? toRunView(r.rows[0]) : null;
  }
}
