import { LabInputError, LabNotConfiguredError, type DatajudResult } from "../datajud.client";
import { classifyDatajudResult, decideSnapshot, DEFAULT_ITEM_RETRY, nextRetry, type RetryConfig } from "./collection-policy";
import type { ClaimedItem, ClaimedRun, CollectionWorkStore, DiscoveryState, PauseRequest, ProcessDiscoverySource } from "./collection.ports";
import type { ItemOutcome } from "./collection.types";
import { CircuitBreaker, RequestPacer, systemClock, type BreakerConfig, type Clock } from "./request-pacer";

/** Porta da fonte de detalhe. `DatajudClient` já a satisfaz. */
export interface ProcessDetailSource {
  searchByNumber(numeroProcesso: string): Promise<DatajudResult>;
}

export type CollectionConfig = {
  /** Intervalo mínimo entre consultas ao DataJud (fim de uma até o início da outra). */
  datajudMinIntervalMs: number;
  /** Intervalo mínimo entre páginas do DJEN. */
  discoveryMinIntervalMs: number;
  breaker: BreakerConfig;
  itemRetry: RetryConfig;
  /** Janela em que um resultado conclusivo ainda é considerado recente na coleta incremental. */
  refreshHours: number;
  runLeaseSeconds: number;
  /** Deve superar o pior caso de uma consulta (timeout x reconsultas), com folga. */
  itemLeaseSeconds: number;
  /** Falhas seguidas tolerados ao listar no DJEN antes de encerrar a execução. */
  discoveryMaxFailures: number;
  /** Espera após a janela do DJEN esgotar ou 429 (a fonte pede 1 min). */
  discoveryRateWaitSeconds: number;
  discoveryRetryWaitSeconds: number;
};

/**
 * Valores iniciais conservadores. O limite do DataJud NAO foi medido e não deve ser sondado com carga:
 * cada consulta leva de dezenas de segundos (medido), então o intervalo só pesa após falhas rápidas (429).
 */
export const DEFAULT_COLLECTION_CONFIG: CollectionConfig = {
  datajudMinIntervalMs: 3_000,
  discoveryMinIntervalMs: 1_500,
  breaker: { failureThreshold: 3, cooldownMs: 300_000, maxCooldownMs: 3_600_000 },
  itemRetry: DEFAULT_ITEM_RETRY,
  refreshHours: 24,
  runLeaseSeconds: 300,
  itemLeaseSeconds: 600,
  discoveryMaxFailures: 3,
  discoveryRateWaitSeconds: 60,
  discoveryRetryWaitSeconds: 120,
};

export type LogFn = (level: "info" | "warn" | "error", event: string, meta: Record<string, string | number | boolean | null>) => void;

export type OrchestratorDeps = {
  store: CollectionWorkStore;
  datajud: ProcessDetailSource;
  discovery: ProcessDiscoverySource;
  workerId: string;
  config?: Partial<CollectionConfig>;
  clock?: Clock;
  random?: () => number;
  /** Nunca recebe OAB, número de processo ou dado de parte: só identificadores internos e contagens. */
  log?: LogFn;
  isStopping?: () => boolean;
};

/** Teto conservador para honrar um `Retry-After` (24 h). */
const MAX_RETRY_AFTER_MS = 24 * 3_600_000;

export type WorkUnit = "discovery" | "item" | "idle";

/**
 * Orquestra DJEN (descoberta) e DataJud (detalhe). Estritamente sequencial: uma única requisição em voo por vez.
 * A unidade de trabalho é `runOnce`; o worker a chama em laço e dorme quando devolve `idle`.
 */
export class CollectionOrchestrator {
  private readonly cfg: CollectionConfig;
  private readonly clock: Clock;
  private readonly random: () => number;
  private readonly log: LogFn;
  private readonly datajudPacer: RequestPacer;
  private readonly discoveryPacer: RequestPacer;
  private readonly breaker: CircuitBreaker;
  private busy = false;

  constructor(private readonly deps: OrchestratorDeps) {
    this.cfg = { ...DEFAULT_COLLECTION_CONFIG, ...deps.config };
    this.clock = deps.clock ?? systemClock;
    this.random = deps.random ?? Math.random;
    this.log = deps.log ?? (() => undefined);
    this.datajudPacer = new RequestPacer(this.cfg.datajudMinIntervalMs, this.clock);
    this.discoveryPacer = new RequestPacer(this.cfg.discoveryMinIntervalMs, this.clock);
    this.breaker = new CircuitBreaker(this.cfg.breaker);
  }

  private get stopping(): boolean {
    return this.deps.isStopping?.() ?? false;
  }

  /** Executa uma unidade: descoberta de uma execução ou um item. Nunca em paralelo consigo mesma. */
  async runOnce(): Promise<WorkUnit> {
    if (this.busy) throw new Error("orchestrator_reentrancy");
    this.busy = true;
    try {
      if (this.stopping) return "idle";
      const run = await this.deps.store.claimRun(this.deps.workerId, this.cfg.runLeaseSeconds);
      if (run) {
        await this.discover(run);
        return "discovery";
      }
      const item = await this.deps.store.claimItem(this.deps.workerId, this.cfg.itemLeaseSeconds);
      if (item) {
        await this.processItem(item);
        return "item";
      }
      return "idle";
    } finally {
      this.busy = false;
    }
  }

  /** Processa até não haver trabalho elegível agora (ou até pedirem para parar). */
  async runUntilIdle(): Promise<{ discoveries: number; items: number }> {
    const done = { discoveries: 0, items: 0 };
    for (;;) {
      const unit = await this.runOnce();
      if (unit === "idle") return done;
      if (unit === "discovery") done.discoveries += 1;
      else done.items += 1;
    }
  }

  private async discover(run: ClaimedRun): Promise<void> {
    const { store, discovery, workerId } = this.deps;
    let state: DiscoveryState = run.discoveryState;
    let pagina = state.proximaPagina ?? 1;
    for (;;) {
      if (this.stopping) {
        await store.releaseRun(run.runId, workerId);
        this.log("info", "collection.discovery.released", { runId: run.runId });
        return;
      }
      await this.discoveryPacer.wait();
      const page = await discovery.fetchPage(run.query, pagina);
      this.discoveryPacer.markDone();

      if (page.failure) {
        const falhas = (state.falhas ?? 0) + 1;
        const code = page.failure.code;
        if (!page.failure.retryable || falhas > this.cfg.discoveryMaxFailures) {
          await store.failRun(run.runId, workerId, `DJEN_${code}`);
          this.log("error", "collection.discovery.failed", { runId: run.runId, code, falhas });
          return;
        }
        state = { ...state, proximaPagina: pagina, falhas };
        await store.recordDiscovery(run, workerId, { processes: [], state, done: false, refreshHours: this.cfg.refreshHours, leaseSeconds: this.cfg.runLeaseSeconds });
        const wait = code === "RATE_LIMITED" ? this.cfg.discoveryRateWaitSeconds : this.cfg.discoveryRetryWaitSeconds;
        await store.pauseRun(run.runId, workerId, `DJEN_${code}`, wait);
        this.log("warn", "collection.discovery.paused", { runId: run.runId, code, falhas, waitSeconds: wait });
        return;
      }

      const done = page.proximaPagina === null;
      state = {
        proximaPagina: page.proximaPagina ?? undefined,
        paginasConsultadas: (state.paginasConsultadas ?? 0) + 1,
        totalNaFonte: page.totalNaFonte,
        totalTruncado: page.totalTruncado,
        descartados: (state.descartados ?? 0) + page.descartados,
        falhas: 0,
        motivoParada: done ? "completo" : undefined,
      };
      await store.recordDiscovery(run, workerId, {
        processes: page.processes,
        state,
        done,
        refreshHours: this.cfg.refreshHours,
        leaseSeconds: this.cfg.runLeaseSeconds,
      });
      this.log("info", "collection.discovery.page", { runId: run.runId, found: page.processes.length, done, truncated: page.totalTruncado });
      if (done) return;
      pagina = page.proximaPagina!;
      if (page.janelaEsgotada) {
        await store.pauseRun(run.runId, workerId, "DJEN_RATE_WINDOW", this.cfg.discoveryRateWaitSeconds);
        this.log("info", "collection.discovery.paused", { runId: run.runId, code: "RATE_WINDOW", waitSeconds: this.cfg.discoveryRateWaitSeconds });
        return;
      }
    }
  }

  private async processItem(claim: ClaimedItem): Promise<void> {
    const { store, datajud, workerId } = this.deps;
    await this.datajudPacer.wait();
    const started = this.clock.now();
    let outcome: ItemOutcome;
    try {
      outcome = classifyDatajudResult(await datajud.searchByNumber(claim.processNumber));
    } catch (err) {
      this.datajudPacer.markDone();
      if (err instanceof LabNotConfiguredError) {
        // Configuração ausente não é falha do processo: devolve o item sem gastar tentativa e interrompe o laço.
        await store.releaseItem(claim.itemId, workerId);
        throw err;
      }
      outcome = syntheticOutcome(err instanceof LabInputError ? "INVALID_NUMBER" : "UNEXPECTED_ERROR", err instanceof LabInputError);
      this.log("error", "collection.item.error", { itemId: claim.itemId, kind: err instanceof Error ? err.name : "unknown" });
    }
    this.datajudPacer.markDone();
    // Retry-After: nenhuma requisição à fonte antes do pedido (vale também para os demais itens)
    const retryAfterMs = outcome.retryAfterMs ?? 0;
    if (retryAfterMs > 0) this.datajudPacer.holdFor(Math.min(retryAfterMs, MAX_RETRY_AFTER_MS));
    const durationMs = this.clock.now() - started;

    const context = await store.itemContext(claim.itemId, workerId);
    const decision = decideSnapshot(context, outcome);
    const retry = outcome.status === "INCOMPLETE" && outcome.retryable ? nextRetry(claim.attempts, this.cfg.itemRetry, this.random) : { retry: false as const };
    const pause = this.pauseFor(outcome);
    // o item e a pausa nunca antecipam o que a fonte pediu
    const askedMs = Math.min(retryAfterMs, MAX_RETRY_AFTER_MS);
    const retryDelayMs = retry.retry ? Math.max(retry.delayMs, askedMs) : null;
    if (pause?.mode === "TIMER") pause.seconds = Math.max(pause.seconds, Math.ceil(askedMs / 1000));

    await store.recordOutcome(claim.itemId, workerId, {
      outcome,
      decision,
      retryDelayMs,
      durationMs,
      pause,
    });
    const mem = process.memoryUsage();
    this.log(outcome.status === "INCOMPLETE" || outcome.status === "FAILED_PERMANENT" ? "warn" : "info", "collection.item.recorded", {
      itemId: claim.itemId,
      runId: claim.runId,
      status: outcome.status,
      reason: outcome.reason,
      attempts: claim.attempts,
      httpRequests: outcome.metrics?.httpRequests ?? null,
      reconsultas: outcome.metrics?.reconsultas ?? null,
      budgetExhausted: outcome.metrics?.budgetExhausted ?? null,
      retryAfterMs: outcome.retryAfterMs ?? null,
      rssMb: Math.round(mem.rss / 1048576),
      heapMb: Math.round(mem.heapUsed / 1048576),
      decision: decision.action,
      paused: pause !== null,
      durationMs,
    });
  }

  /** Falha de credencial exige ação humana; instabilidade repetida abre o disjuntor e pausa a execução por um tempo. */
  private pauseFor(outcome: ItemOutcome): PauseRequest | null {
    if (outcome.haltRun) return { mode: "MANUAL" };
    if (outcome.status === "INCOMPLETE" && outcome.retryable) {
      const verdict = this.breaker.onFailure(outcome.failureCode === "RATE_LIMITED" ? "rate-limit" : "transient");
      return verdict.open ? { mode: "TIMER", seconds: Math.ceil(verdict.cooldownMs / 1000) } : null;
    }
    if (outcome.status !== "INCOMPLETE" && outcome.status !== "FAILED_PERMANENT") this.breaker.onSuccess();
    return null;
  }
}

function syntheticOutcome(reason: string, permanent: boolean): ItemOutcome {
  return {
    status: permanent ? "FAILED_PERMANENT" : "INCOMPLETE",
    retryable: !permanent,
    haltRun: false,
    reason,
    failureCode: reason,
    httpStatus: null,
    candidate: null,
  };
}
