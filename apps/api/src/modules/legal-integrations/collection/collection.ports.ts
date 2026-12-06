import type { SnapshotCandidate, SnapshotDecision, StoredSnapshotState, ItemOutcome } from "./collection.types";

/** Consulta que originou a coleta: somente o necessário para descobrir e retomar. Nunca é logada. */
export type CollectionQuery = {
  numeroOab: string;
  ufOab: string;
  /** Valores aceitos pelo DJEN. */
  itensPorPagina?: 5 | 100;
  /** yyyy-mm-dd; limita a descoberta (coleta incremental). */
  dataInicio?: string;
};

/** Checkpoint da descoberta no DJEN; permite retomar da próxima página. */
export type DiscoveryState = {
  proximaPagina?: number;
  motivoParada?: string;
  paginasConsultadas?: number;
  totalNaFonte?: number | null;
  totalTruncado?: boolean;
  /** Números fora do padrão ou de outro tribunal, contados sem guardar o conteúdo. */
  descartados?: number;
  /** Falhas seguidas ao listar no DJEN; zera a cada página lida. */
  falhas?: number;
};

/** Somente número e data da última publicação: nenhum dado de parte, advogado ou teor. */
export type DiscoveredProcess = { numero: string; ultimaPublicacao?: string | null; invalido?: boolean };

/** Uma página da descoberta no DJEN, já reduzida ao mínimo necessário (número e data da publicação). */
export type DiscoveryPage = {
  processes: DiscoveredProcess[];
  descartados: number;
  totalNaFonte: number | null;
  totalTruncado: boolean;
  /** Próxima página a consultar; null quando a fonte se esgotou. */
  proximaPagina: number | null;
  /** A fonte informou que a janela de requisições acabou: esperar antes da próxima página. */
  janelaEsgotada: boolean;
  failure: { code: string; retryable: boolean } | null;
};

export interface ProcessDiscoverySource {
  fetchPage(query: CollectionQuery, pagina: number): Promise<DiscoveryPage>;
}

export type ClaimedRun = {
  runId: string;
  mode: "FULL" | "INCREMENTAL";
  query: CollectionQuery;
  discoveryState: DiscoveryState;
};

export type ClaimedItem = { itemId: string; runId: string; processNumber: string; attempts: number };

export type DiscoveryBatch = {
  processes: DiscoveredProcess[];
  state: DiscoveryState;
  done: boolean;
  /** Janela (horas) de um resultado conclusivo ainda considerado recente na coleta incremental. */
  refreshHours: number;
  leaseSeconds: number;
};

export type PauseRequest = { mode: "TIMER"; seconds: number } | { mode: "MANUAL" };

export type RecordedOutcome = {
  outcome: ItemOutcome;
  decision: SnapshotDecision;
  /** Espera até a próxima tentativa (somente INCOMPLETE retentável); null encerra as tentativas do item. */
  retryDelayMs: number | null;
  durationMs: number;
  pause: PauseRequest | null;
};

/**
 * Porta da fila de coleta, usada pelo worker. O adaptador de produção só executa funções SECURITY DEFINER;
 * o adaptador em memória existe para testar o orquestrador sem banco.
 */
export interface CollectionWorkStore {
  claimRun(workerId: string, leaseSeconds: number): Promise<ClaimedRun | null>;
  recordDiscovery(run: ClaimedRun, workerId: string, batch: DiscoveryBatch): Promise<void>;
  pauseRun(runId: string, workerId: string, reason: string, resumeAfterSeconds: number | null): Promise<void>;
  releaseRun(runId: string, workerId: string): Promise<void>;
  failRun(runId: string, workerId: string, reason: string): Promise<void>;

  claimItem(workerId: string, leaseSeconds: number): Promise<ClaimedItem | null>;
  itemContext(itemId: string, workerId: string): Promise<StoredSnapshotState>;
  recordOutcome(itemId: string, workerId: string, recorded: RecordedOutcome): Promise<void>;
  releaseItem(itemId: string, workerId: string): Promise<void>;
}

export type { SnapshotCandidate };
