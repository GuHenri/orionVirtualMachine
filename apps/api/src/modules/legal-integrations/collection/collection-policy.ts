import { isConclusive, type DatajudProcess, type DatajudResult } from "../datajud.client";
import {
  ITEM_STATUSES,
  OPEN_ITEM_STATUSES,
  type ItemOutcome,
  type ItemStatus,
  type PersistedProcess,
  type RunSummary,
  type SnapshotCandidate,
  type SnapshotDecision,
  type StoredSnapshotState,
} from "./collection.types";

/** Falhas em que repetir a consulta não adianta. */
const PERMANENT_FAILURES = new Set(["BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN", "INVALID_JSON"]);
/** Falhas que invalidam a coleta inteira (credencial ou acesso). */
const RUN_HALTING_FAILURES = new Set(["UNAUTHORIZED", "FORBIDDEN"]);

/**
 * Registro sigiloso (RF09): `nivelSigilo` diferente de 0 — inclusive ausente, porque sem a informação não dá para
 * afirmar que é público (falha fechada). Mantém só identificação e datas; descarta classe, assuntos, órgão e movimentos.
 */
export function isSigiloso(p: DatajudProcess): boolean {
  return p.nivelSigilo !== 0;
}

export function redactForSigilo(p: DatajudProcess): PersistedProcess {
  return {
    id: p.id,
    numeroProcesso: p.numeroProcesso,
    tribunal: p.tribunal,
    grau: p.grau,
    classe: null,
    assuntos: [],
    orgaoJulgador: null,
    dataAjuizamento: null,
    nivelSigilo: p.nivelSigilo,
    sistema: null,
    formato: null,
    dataHoraUltimaAtualizacao: p.dataHoraUltimaAtualizacao,
    movimentos: [],
    camposAusentes: [],
    classeCodigo: null,
    assuntosDetalhe: [],
    orgaoJulgadorCodigo: null,
    orgaoJulgadorCodigoMunicipioIBGE: null,
    timestamp: p.timestamp,
    restritoPorSigilo: true,
  };
}

function maxIso(values: (string | null)[]): string | null {
  const present = values.filter((v): v is string => v !== null);
  return present.length === 0 ? null : present.reduce((a, b) => (b > a ? b : a));
}

function buildCandidate(quality: "CONCLUSIVE" | "PARTIAL", processos: DatajudProcess[]): SnapshotCandidate {
  const persisted: PersistedProcess[] = processos.map((p) => (isSigiloso(p) ? redactForSigilo(p) : { ...p, restritoPorSigilo: false }));
  const levels = processos.map((p) => p.nivelSigilo).filter((n): n is number => n !== null);
  return {
    quality,
    processos: persisted,
    movementCount: persisted.reduce((n, p) => n + p.movimentos.length, 0),
    sourceUpdatedAt: maxIso(processos.map((p) => p.dataHoraUltimaAtualizacao)),
    sourceTimestamp: maxIso(processos.map((p) => p.timestamp)),
    sigiloLevel: levels.length > 0 ? Math.max(...levels) : null,
  };
}

/** Traduz a resposta do DataJud em resultado de item. Nunca trata resposta incompleta como ausência. */
export function classifyDatajudResult(result: DatajudResult): ItemOutcome {
  const failure = result.upstream.failure;
  const base = {
    httpStatus: result.upstream.httpStatus,
    retryAfterMs: result.upstream.retryAfterMs ?? null,
    metrics: {
      httpRequests: result.upstream.attempts,
      reconsultas: result.reconsultas ?? 0,
      budgetExhausted: result.orcamento?.esgotado ?? result.upstream.deadlineHit === true,
      upstreamMs: result.upstream.durationMs,
    },
  };
  if (failure) {
    const permanent = PERMANENT_FAILURES.has(failure.code);
    return {
      ...base,
      status: permanent ? "FAILED_PERMANENT" : "INCOMPLETE",
      retryable: !permanent,
      haltRun: RUN_HALTING_FAILURES.has(failure.code),
      reason: failure.code,
      failureCode: failure.code,
      candidate: null,
    };
  }
  if (!isConclusive(result)) {
    return {
      ...base,
      status: "INCOMPLETE",
      retryable: true,
      haltRun: false,
      reason: "PARTIAL_SHARDS",
      failureCode: null,
      candidate: result.processos.length > 0 ? buildCandidate("PARTIAL", result.processos) : null,
    };
  }
  if (result.total !== null && result.total > result.processos.length) {
    return {
      ...base,
      status: "INCOMPLETE",
      retryable: false,
      haltRun: false,
      reason: "TRUNCATED_HITS",
      failureCode: null,
      candidate: result.processos.length > 0 ? buildCandidate("PARTIAL", result.processos) : null,
    };
  }
  if (result.processos.length === 0) {
    return { ...base, status: "CONCLUSIVE_NOT_FOUND", retryable: false, haltRun: false, reason: null, failureCode: null, candidate: null };
  }
  const candidate = buildCandidate("CONCLUSIVE", result.processos);
  return {
    ...base,
    status: candidate.processos.every((p) => p.restritoPorSigilo) ? "SKIPPED_SIGILO" : "CONCLUSIVE_DATA",
    retryable: false,
    haltRun: false,
    reason: null,
    failureCode: null,
    candidate,
  };
}

/**
 * Decide o que fazer com o último resultado guardado. Invariante: um resultado conclusivo com dados nunca é
 * substituído por resposta incompleta, ausência ou fonte mais antiga.
 */
export function decideSnapshot(prev: StoredSnapshotState | null, outcome: ItemOutcome): SnapshotDecision {
  const keep = (reason: string, anomaly: SnapshotDecision["anomaly"] = null): SnapshotDecision => ({ action: "KEEP", reason, anomaly });
  const prevQuality = prev?.quality ?? "NONE";
  const next = outcome.candidate;

  if (outcome.status === "CONCLUSIVE_NOT_FOUND") {
    if (prevQuality === "CONCLUSIVE" || prevQuality === "PARTIAL") {
      return keep("fonte respondeu vazio, mas já há dados guardados", "CONCLUSIVE_EMPTY_OVER_DATA");
    }
    return { action: prevQuality === "NOT_FOUND" ? "TOUCH" : "REPLACE", reason: "ausência confirmada pela fonte", anomaly: null };
  }
  if (!next) return keep("sem dados nesta tentativa");

  if (next.quality === "PARTIAL") {
    if (prevQuality === "CONCLUSIVE") return keep("resultado parcial não substitui conclusivo");
    if (prevQuality === "PARTIAL") {
      return next.movementCount > (prev?.movementCount ?? 0)
        ? { action: "REPLACE", reason: "parcial com mais movimentos", anomaly: null }
        : keep("parcial não traz mais movimentos que o guardado");
    }
    return { action: "REPLACE", reason: "primeiro dado disponível (parcial)", anomaly: null };
  }

  // candidato conclusivo
  if (prevQuality === "CONCLUSIVE" && prev) {
    if (prev.sourceUpdatedAt && next.sourceUpdatedAt) {
      if (next.sourceUpdatedAt < prev.sourceUpdatedAt) return keep("fonte devolveu registro mais antigo", "OLDER_SOURCE");
      if (next.sourceUpdatedAt === prev.sourceUpdatedAt) return { action: "TOUCH", reason: "sem alteração na fonte", anomaly: null };
    }
  }
  return { action: "REPLACE", reason: "resultado conclusivo", anomaly: null };
}

export type RetryConfig = { baseMs: number; maxMs: number; maxAttempts: number };
export const DEFAULT_ITEM_RETRY: RetryConfig = { baseMs: 120_000, maxMs: 3_600_000, maxAttempts: 4 };

/** Backoff exponencial com jitter por item. `attempts` é a contagem já feita (inclui a que acabou de falhar). */
export function nextRetry(
  attempts: number,
  cfg: RetryConfig = DEFAULT_ITEM_RETRY,
  random: () => number = Math.random,
): { retry: false } | { retry: true; delayMs: number } {
  if (attempts >= cfg.maxAttempts) return { retry: false };
  const exp = Math.min(cfg.maxMs, cfg.baseMs * 2 ** Math.max(0, attempts - 1));
  return { retry: true, delayMs: Math.round(exp * (0.75 + random() * 0.5)) };
}

export function emptyCounts(): Record<ItemStatus, number> {
  return Object.fromEntries(ITEM_STATUSES.map((s) => [s, 0])) as Record<ItemStatus, number>;
}

export type ItemProgress = { status: ItemStatus; /** Há nova tentativa agendada (item ainda aberto). */ retryScheduled?: boolean };

/**
 * Resumo da coleta: a soma dos estados sempre fecha com o total (nenhum processo some em silêncio).
 * Item aberto = PENDING, RUNNING ou INCOMPLETE com nova tentativa agendada; a coleta só termina quando não resta nenhum.
 */
export function summarizeRun(items: readonly ItemProgress[]): RunSummary {
  const counts = emptyCounts();
  for (const i of items) counts[i.status] += 1;
  const open = items.some((i) => OPEN_ITEM_STATUSES.includes(i.status) || (i.status === "INCOMPLETE" && i.retryScheduled === true));
  const gaps = counts.INCOMPLETE > 0 || counts.FAILED_PERMANENT > 0;
  return { total: items.length, counts, status: open ? "RUNNING" : gaps ? "COMPLETED_WITH_GAPS" : "COMPLETED" };
}
