import type { DatajudProcess } from "../datajud.client";

/**
 * Coleta Processual (`ProcessCollection`): tipos compartilhados por política, orquestrador e repositórios.
 * Sem dependência de banco, framework ou rede.
 */

/** Estado de um processo dentro de uma coleta. Nenhum estado significa "o processo existe/não existe" sem a fonte dizer. */
export const ITEM_STATUSES = [
  "PENDING",
  "RUNNING",
  /** A fonte respondeu sem falha e trouxe dados. */
  "CONCLUSIVE_DATA",
  /** A fonte respondeu sem falha e sem resultado: ausência confirmada pela fonte, não erro. */
  "CONCLUSIVE_NOT_FOUND",
  /** Partição rejeitada, 429, timeout, 5xx ou rede: tentar de novo mais tarde. */
  "INCOMPLETE",
  /** 400/401/403/JSON inválido: repetir não resolve. */
  "FAILED_PERMANENT",
  /** Todos os registros são sigilosos (RF09): só metadados públicos foram guardados. */
  "SKIPPED_SIGILO",
  /** Número fora do padrão CNJ/TJDFT: nunca consultado. */
  "SKIPPED_INVALID_NUMBER",
] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/** Itens que ainda exigem trabalho nesta coleta. */
export const OPEN_ITEM_STATUSES: readonly ItemStatus[] = ["PENDING", "RUNNING"];

export const RUN_STATUSES = ["QUEUED", "RUNNING", "PAUSED", "COMPLETED", "COMPLETED_WITH_GAPS", "FAILED", "CANCELLED"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** Qualidade do último resultado guardado para o processo. */
export const SNAPSHOT_QUALITIES = ["NONE", "PARTIAL", "CONCLUSIVE", "NOT_FOUND"] as const;
export type SnapshotQuality = (typeof SNAPSHOT_QUALITIES)[number];

/** Registro do DataJud como é persistido. Registro sigiloso mantém só metadados públicos (RF09). */
export type PersistedProcess = DatajudProcess & { restritoPorSigilo: boolean };

export type SnapshotCandidate = {
  quality: Exclude<SnapshotQuality, "NONE">;
  processos: PersistedProcess[];
  movementCount: number;
  /** Maior `dataHoraUltimaAtualizacao` entre os registros. */
  sourceUpdatedAt: string | null;
  /** Maior `@timestamp` entre os registros. */
  sourceTimestamp: string | null;
  /** Maior nível de sigilo entre os registros (null quando a fonte não informou). */
  sigiloLevel: number | null;
};

/** Métricas de UMA consulta (sem dado pessoal): separam requisições HTTP de reconsultas internas. */
export type ConsultaMetrics = {
  /** Requisições HTTP efetivamente feitas ao DataJud nesta consulta (inclui reconsultas e novas tentativas de rede). */
  httpRequests: number;
  /** Novas consultas feitas dentro do cliente por resposta incompleta. */
  reconsultas: number;
  /** O orçamento total de tempo por processo impediu reconsultas ou encurtou requisições. */
  budgetExhausted: boolean;
  upstreamMs: number;
};

export type ItemOutcome = {
  status: Extract<ItemStatus, "CONCLUSIVE_DATA" | "CONCLUSIVE_NOT_FOUND" | "INCOMPLETE" | "FAILED_PERMANENT" | "SKIPPED_SIGILO">;
  /** Pode valer a pena tentar de novo (nesta ou em outra coleta). */
  retryable: boolean;
  /** Falha que afeta a coleta inteira (chave inválida ou acesso negado): pausar em vez de repetir por item. */
  haltRun: boolean;
  /** Motivo curto e sem dado pessoal (código da falha, PARTIAL_SHARDS, TRUNCATED_HITS...). */
  reason: string | null;
  failureCode: string | null;
  httpStatus: number | null;
  candidate: SnapshotCandidate | null;
  /** `Retry-After` pedido pela fonte (ms); o agendador não tenta o item nem a fonte antes disso. */
  retryAfterMs?: number | null;
  metrics?: ConsultaMetrics;
};

export type StoredSnapshotState = {
  quality: SnapshotQuality;
  movementCount: number;
  sourceUpdatedAt: string | null;
};

export type SnapshotDecision = {
  /** REPLACE grava o candidato; TOUCH só renova `collected_at`; KEEP preserva o que existe. */
  action: "REPLACE" | "TOUCH" | "KEEP";
  reason: string;
  /** Situação que merece registro no item (resposta da fonte contradiz o que já temos). */
  anomaly: "CONCLUSIVE_EMPTY_OVER_DATA" | "OLDER_SOURCE" | null;
};

export type RunSummary = {
  total: number;
  counts: Record<ItemStatus, number>;
  status: Extract<RunStatus, "RUNNING" | "COMPLETED" | "COMPLETED_WITH_GAPS">;
};
