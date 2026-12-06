import type {
  ClaimedItem,
  ClaimedRun,
  CollectionQuery,
  CollectionWorkStore,
  DiscoveryBatch,
  DiscoveryState,
  RecordedOutcome,
} from "./collection.ports";
import type { ItemStatus, RunStatus, SnapshotCandidate, SnapshotQuality, StoredSnapshotState } from "./collection.types";

const ITEM_OPEN: readonly ItemStatus[] = ["PENDING", "RUNNING"];

export type MemRun = {
  id: string;
  tenantId: string;
  mode: "FULL" | "INCREMENTAL";
  status: RunStatus;
  query: CollectionQuery;
  discoveryState: DiscoveryState;
  discoveryDone: boolean;
  pauseReason: string | null;
  nextAttemptAt: number | null;
  lockedBy: string | null;
  lockedUntil: number | null;
  seq: number;
  finishedAt: number | null;
};
export type MemItem = {
  id: string;
  runId: string;
  tenantId: string;
  processNumber: string;
  status: ItemStatus;
  attempts: number;
  nextAttemptAt: number | null;
  lastReason: string | null;
  anomaly: string | null;
  lockedBy: string | null;
  lockedUntil: number | null;
  seq: number;
};
export type MemTracked = {
  quality: SnapshotQuality;
  snapshot: SnapshotCandidate["processos"] | null;
  movementCount: number;
  sourceUpdatedAt: string | null;
  collectedAt: number | null;
  lastPublicationAt: string | null;
  lastItemStatus: string | null;
};

export class CollectionNotOwnedError extends Error {
  constructor(what: "run" | "item") {
    super(`collection_${what}_not_owned`);
  }
}

/**
 * Adaptador em memória: replica as regras das funções SQL para testar o orquestrador sem banco.
 * A equivalência com o PostgreSQL é garantida pela mesma suíte de contrato nos dois adaptadores.
 */
export class InMemoryCollectionWorkStore implements CollectionWorkStore {
  readonly runs = new Map<string, MemRun>();
  readonly items = new Map<string, MemItem>();
  readonly tracked = new Map<string, MemTracked>();
  readonly audit: { action: string; tenantId: string; counts?: Record<string, number> }[] = [];
  private seq = 0;
  private ids = 0;

  constructor(private readonly clock: { now: () => number } = { now: () => Date.now() }) {}

  private id(prefix: string): string {
    this.ids += 1;
    return `${prefix}-${this.ids}`;
  }
  private key(tenantId: string, n: string): string {
    return `${tenantId}|${n}`;
  }

  /** Apoio de teste: cria uma execução como a API faria. */
  createRun(tenantId: string, query: CollectionQuery, mode: "FULL" | "INCREMENTAL" = "FULL"): string {
    const id = this.id("run");
    this.seq += 1;
    this.runs.set(id, {
      id, tenantId, mode, status: "QUEUED", query, discoveryState: {}, discoveryDone: false, pauseReason: null,
      nextAttemptAt: null, lockedBy: null, lockedUntil: null, seq: this.seq, finishedAt: null,
    });
    return id;
  }

  async claimRun(workerId: string, leaseSeconds: number): Promise<ClaimedRun | null> {
    const now = this.clock.now();
    const run = [...this.runs.values()]
      .filter(
        (r) =>
          !r.discoveryDone &&
          (r.status === "QUEUED" ||
            (r.status === "RUNNING" && r.lockedUntil !== null && r.lockedUntil < now) ||
            (r.status === "PAUSED" && r.nextAttemptAt !== null && r.nextAttemptAt <= now)),
      )
      .sort((a, b) => a.seq - b.seq)[0];
    if (!run) return null;
    Object.assign(run, { status: "RUNNING", lockedBy: workerId, lockedUntil: now + leaseSeconds * 1000, nextAttemptAt: null, pauseReason: null });
    return { runId: run.id, mode: run.mode, query: run.query, discoveryState: run.discoveryState };
  }

  private ownedRun(runId: string, workerId: string): MemRun {
    const run = this.runs.get(runId);
    if (!run || run.lockedBy !== workerId || run.status !== "RUNNING") throw new CollectionNotOwnedError("run");
    return run;
  }

  async recordDiscovery(run: ClaimedRun, workerId: string, b: DiscoveryBatch): Promise<void> {
    const r = this.ownedRun(run.runId, workerId);
    const now = this.clock.now();
    const valid = new Map<string, string | null>();
    for (const p of b.processes) {
      if (p.invalido) continue;
      const prev = valid.get(p.numero) ?? null;
      const next = p.ultimaPublicacao ?? null;
      valid.set(p.numero, prev !== null && (next === null || prev > next) ? prev : next);
    }
    for (const [numero, publicacao] of valid) {
      const k = this.key(r.tenantId, numero);
      const t = this.tracked.get(k) ?? { quality: "NONE", snapshot: null, movementCount: 0, sourceUpdatedAt: null, collectedAt: null, lastPublicationAt: null, lastItemStatus: null };
      if (publicacao !== null && (t.lastPublicationAt === null || publicacao > t.lastPublicationAt)) t.lastPublicationAt = publicacao;
      this.tracked.set(k, t);
      const refreshMs = b.refreshHours * 3_600_000;
      const wanted =
        r.mode === "FULL" ||
        t.quality === "NONE" ||
        t.quality === "PARTIAL" ||
        t.collectedAt === null ||
        t.collectedAt < now - refreshMs ||
        (t.lastPublicationAt !== null && t.lastPublicationAt > new Date(t.collectedAt).toISOString().slice(0, 10));
      if (wanted) this.addItem(r, numero, "PENDING", now);
    }
    for (const p of b.processes) {
      const digits = p.numero.replace(/[^0-9]/g, "");
      if (p.invalido && /^[0-9]{1,25}$/.test(digits)) this.addItem(r, digits, "SKIPPED_INVALID_NUMBER", null, "INVALID_NUMBER");
    }
    r.discoveryState = b.state;
    r.discoveryDone = b.done;
    if (b.done) {
      r.lockedBy = null;
      r.lockedUntil = null;
    } else {
      r.lockedUntil = now + b.leaseSeconds * 1000;
    }
    if (b.done) this.finishIfDone(r.id);
  }

  private addItem(run: MemRun, processNumber: string, status: ItemStatus, nextAttemptAt: number | null, reason: string | null = null): void {
    if ([...this.items.values()].some((i) => i.runId === run.id && i.processNumber === processNumber)) return;
    this.seq += 1;
    const id = this.id("item");
    this.items.set(id, {
      id, runId: run.id, tenantId: run.tenantId, processNumber, status, attempts: 0,
      nextAttemptAt: status === "PENDING" ? (nextAttemptAt ?? this.clock.now()) : null,
      lastReason: reason, anomaly: null, lockedBy: null, lockedUntil: null, seq: this.seq,
    });
  }

  async pauseRun(runId: string, workerId: string, reason: string, resumeAfterSeconds: number | null): Promise<void> {
    const run = this.ownedRun(runId, workerId);
    Object.assign(run, {
      status: "PAUSED", pauseReason: reason.slice(0, 100), lockedBy: null, lockedUntil: null,
      nextAttemptAt: resumeAfterSeconds === null ? null : this.clock.now() + resumeAfterSeconds * 1000,
    });
  }

  async releaseRun(runId: string, workerId: string): Promise<void> {
    const run = this.runs.get(runId);
    if (run && run.lockedBy === workerId && run.status === "RUNNING" && !run.discoveryDone) {
      Object.assign(run, { status: "QUEUED", lockedBy: null, lockedUntil: null });
    }
  }

  async failRun(runId: string, workerId: string, reason: string): Promise<void> {
    const run = this.ownedRun(runId, workerId);
    Object.assign(run, { status: "FAILED", pauseReason: reason.slice(0, 100), finishedAt: this.clock.now(), lockedBy: null, lockedUntil: null, nextAttemptAt: null });
    this.audit.push({ action: "collection.run.failed", tenantId: run.tenantId });
  }

  async claimItem(workerId: string, leaseSeconds: number): Promise<ClaimedItem | null> {
    const now = this.clock.now();
    const item = [...this.items.values()]
      .filter((i) => {
        const run = this.runs.get(i.runId)!;
        const runOk = run.discoveryDone && (run.status === "RUNNING" || (run.status === "PAUSED" && run.nextAttemptAt !== null && run.nextAttemptAt <= now));
        const itemOk =
          ((i.status === "PENDING" || i.status === "INCOMPLETE") && i.nextAttemptAt !== null && i.nextAttemptAt <= now) ||
          (i.status === "RUNNING" && i.lockedUntil !== null && i.lockedUntil < now);
        return runOk && itemOk;
      })
      .sort((a, b) => (a.nextAttemptAt ?? 0) - (b.nextAttemptAt ?? 0) || a.seq - b.seq)[0];
    if (!item) return null;
    const run = this.runs.get(item.runId)!;
    if (run.status === "PAUSED") Object.assign(run, { status: "RUNNING", nextAttemptAt: null, pauseReason: null });
    Object.assign(item, { status: "RUNNING", attempts: item.attempts + 1, lockedBy: workerId, lockedUntil: now + leaseSeconds * 1000 });
    return { itemId: item.id, runId: item.runId, processNumber: item.processNumber, attempts: item.attempts };
  }

  private ownedItem(itemId: string, workerId: string): MemItem {
    const item = this.items.get(itemId);
    if (!item || item.lockedBy !== workerId || item.status !== "RUNNING") throw new CollectionNotOwnedError("item");
    return item;
  }

  async itemContext(itemId: string, workerId: string): Promise<StoredSnapshotState> {
    const item = this.ownedItem(itemId, workerId);
    const t = this.tracked.get(this.key(item.tenantId, item.processNumber));
    return t ? { quality: t.quality, movementCount: t.movementCount, sourceUpdatedAt: t.sourceUpdatedAt } : { quality: "NONE", movementCount: 0, sourceUpdatedAt: null };
  }

  async recordOutcome(itemId: string, workerId: string, rec: RecordedOutcome): Promise<void> {
    const item = this.ownedItem(itemId, workerId);
    const { outcome, decision } = rec;
    const k = this.key(item.tenantId, item.processNumber);
    const t = this.tracked.get(k) ?? { quality: "NONE" as SnapshotQuality, snapshot: null, movementCount: 0, sourceUpdatedAt: null, collectedAt: null, lastPublicationAt: null, lastItemStatus: null };
    const cand = outcome.candidate;
    let action = decision.action;
    let anomaly: string | null = decision.anomaly;
    if (action === "REPLACE") {
      if (cand === null && outcome.status !== "CONCLUSIVE_NOT_FOUND") action = "KEEP";
      else if (t.quality === "CONCLUSIVE" && cand !== null && cand.quality !== "CONCLUSIVE") action = "KEEP";
      else if ((t.quality === "CONCLUSIVE" || t.quality === "PARTIAL") && outcome.status === "CONCLUSIVE_NOT_FOUND") action = "KEEP";
      if (action === "KEEP") anomaly = anomaly ?? "DB_GUARD_KEEP";
    }
    const now = this.clock.now();
    if (action === "REPLACE" && cand) {
      Object.assign(t, { quality: cand.quality, snapshot: cand.processos, movementCount: cand.movementCount, sourceUpdatedAt: cand.sourceUpdatedAt, collectedAt: now });
    } else if (action === "REPLACE") {
      Object.assign(t, { quality: "NOT_FOUND", snapshot: null, movementCount: 0, sourceUpdatedAt: null, collectedAt: now });
    } else if (action === "TOUCH") {
      t.collectedAt = now;
    }
    t.lastItemStatus = outcome.status;
    this.tracked.set(k, t);

    const retry = outcome.status === "INCOMPLETE" && rec.retryDelayMs !== null;
    Object.assign(item, {
      status: outcome.status,
      nextAttemptAt: retry ? now + (rec.retryDelayMs ?? 0) : null,
      lastReason: outcome.reason,
      anomaly,
      lockedBy: null,
      lockedUntil: null,
    });
    const run = this.runs.get(item.runId)!;
    if (rec.pause && run.status === "RUNNING") {
      Object.assign(run, {
        status: "PAUSED",
        pauseReason: outcome.reason ?? "PAUSED",
        nextAttemptAt: rec.pause.mode === "TIMER" ? now + rec.pause.seconds * 1000 : null,
      });
    }
    this.finishIfDone(item.runId);
  }

  async releaseItem(itemId: string, workerId: string): Promise<void> {
    const item = this.items.get(itemId);
    if (item && item.lockedBy === workerId && item.status === "RUNNING") {
      Object.assign(item, { status: "PENDING", attempts: Math.max(item.attempts - 1, 0), nextAttemptAt: this.clock.now(), lockedBy: null, lockedUntil: null });
    }
  }

  private finishIfDone(runId: string): void {
    const run = this.runs.get(runId);
    if (!run || (run.status !== "RUNNING" && run.status !== "PAUSED") || !run.discoveryDone) return;
    const items = [...this.items.values()].filter((i) => i.runId === runId);
    if (items.some((i) => ITEM_OPEN.includes(i.status) || (i.status === "INCOMPLETE" && i.nextAttemptAt !== null))) return;
    const gaps = items.some((i) => i.status === "INCOMPLETE" || i.status === "FAILED_PERMANENT");
    const counts: Record<string, number> = {};
    for (const i of items) counts[i.status] = (counts[i.status] ?? 0) + 1;
    Object.assign(run, { status: gaps ? "COMPLETED_WITH_GAPS" : "COMPLETED", finishedAt: this.clock.now(), lockedBy: null, lockedUntil: null, nextAttemptAt: null, pauseReason: null });
    this.audit.push({ action: "collection.run.finished", tenantId: run.tenantId, counts });
  }
}
