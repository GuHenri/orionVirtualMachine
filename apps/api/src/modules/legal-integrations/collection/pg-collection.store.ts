import type pg from "pg";
import type {
  ClaimedItem,
  ClaimedRun,
  CollectionQuery,
  CollectionWorkStore,
  DiscoveryBatch,
  DiscoveryState,
  RecordedOutcome,
} from "./collection.ports";
import type { SnapshotQuality, StoredSnapshotState } from "./collection.types";

type ClaimRunRow = { out_run_id: string; out_mode: "FULL" | "INCREMENTAL"; out_query: CollectionQuery; out_discovery_state: DiscoveryState };
type ClaimItemRow = { out_item_id: string; out_run_id: string; out_process_number: string; out_attempts: number };
type ContextRow = { out_quality: SnapshotQuality; out_movement_count: number; out_source_updated_at: string | null };

/**
 * Adaptador PostgreSQL. Executa exclusivamente funções SECURITY DEFINER de `app_private` (o worker não tem
 * privilégio em tabelas). Cada chamada é uma única instrução, portanto atômica; nenhuma transação fica aberta
 * durante chamadas de rede.
 */
export class PgCollectionWorkStore implements CollectionWorkStore {
  constructor(private readonly pool: pg.Pool) {}

  async claimRun(workerId: string, leaseSeconds: number): Promise<ClaimedRun | null> {
    const r = await this.pool.query<ClaimRunRow>(`SELECT * FROM app_private.claim_collection_run($1, $2)`, [workerId, leaseSeconds]);
    const row = r.rows[0];
    return row ? { runId: row.out_run_id, mode: row.out_mode, query: row.out_query, discoveryState: row.out_discovery_state } : null;
  }

  async recordDiscovery(run: ClaimedRun, workerId: string, b: DiscoveryBatch): Promise<void> {
    await this.pool.query(`SELECT app_private.record_collection_discovery($1::uuid, $2, $3::jsonb, $4::jsonb, $5::boolean, $6::int, $7::int)`, [
      run.runId,
      workerId,
      JSON.stringify(b.processes),
      JSON.stringify(b.state),
      b.done,
      b.refreshHours,
      b.leaseSeconds,
    ]);
  }

  async pauseRun(runId: string, workerId: string, reason: string, resumeAfterSeconds: number | null): Promise<void> {
    await this.pool.query(`SELECT app_private.pause_collection_run($1::uuid, $2, $3, $4::int)`, [runId, workerId, reason, resumeAfterSeconds]);
  }

  async releaseRun(runId: string, workerId: string): Promise<void> {
    await this.pool.query(`SELECT app_private.release_collection_run($1::uuid, $2)`, [runId, workerId]);
  }

  async failRun(runId: string, workerId: string, reason: string): Promise<void> {
    await this.pool.query(`SELECT app_private.fail_collection_run($1::uuid, $2, $3)`, [runId, workerId, reason]);
  }

  async claimItem(workerId: string, leaseSeconds: number): Promise<ClaimedItem | null> {
    const r = await this.pool.query<ClaimItemRow>(`SELECT * FROM app_private.claim_collection_item($1, $2)`, [workerId, leaseSeconds]);
    const row = r.rows[0];
    return row ? { itemId: row.out_item_id, runId: row.out_run_id, processNumber: row.out_process_number, attempts: row.out_attempts } : null;
  }

  async itemContext(itemId: string, workerId: string): Promise<StoredSnapshotState> {
    const r = await this.pool.query<ContextRow>(`SELECT * FROM app_private.collection_item_context($1::uuid, $2)`, [itemId, workerId]);
    const row = r.rows[0];
    if (!row) return { quality: "NONE", movementCount: 0, sourceUpdatedAt: null };
    return { quality: row.out_quality, movementCount: row.out_movement_count, sourceUpdatedAt: row.out_source_updated_at };
  }

  async recordOutcome(itemId: string, workerId: string, rec: RecordedOutcome): Promise<void> {
    const { outcome, decision } = rec;
    await this.pool.query(
      `SELECT app_private.record_collection_outcome($1::uuid, $2, $3, $4::int, $5, $6, $7::int, $8::int, $9, $10, $11::jsonb, $12, $13::int)`,
      [
        itemId,
        workerId,
        outcome.status,
        rec.retryDelayMs,
        outcome.reason,
        outcome.failureCode,
        outcome.httpStatus,
        rec.durationMs,
        decision.action,
        decision.anomaly,
        outcome.candidate ? JSON.stringify(outcome.candidate) : null,
        rec.pause?.mode ?? null,
        rec.pause?.mode === "TIMER" ? rec.pause.seconds : null,
      ],
    );
  }

  async releaseItem(itemId: string, workerId: string): Promise<void> {
    await this.pool.query(`SELECT app_private.release_collection_item($1::uuid, $2)`, [itemId, workerId]);
  }
}
