/**
 * Andamento da busca automática por OAB (descoberta de processos e sugestões de prazo): tipo da execução, textos e estimativa de tempo.
 * Compartilhado pela busca automática do cadastro, pela consulta manual em Vínculos e pelo aviso do Mission Control.
 */
export type Execucao = {
  id?: string;
  status: "RUNNING" | "COMPLETED" | "PARTIAL" | "FAILED" | "INTERRUPTED";
  etapa: "DISCOVERY" | "ANALYSIS" | "DONE";
  processosEncontrados: number;
  processosAnalisados: number;
  publicacoesLidas?: number;
  prazosCriados: number;
  semIndicioDePrazo?: number;
  sigiloNaoVerificado?: number;
  codigoDaFalha?: string | null;
  iniciadoEm?: string;
  aviso?: string;
};

export const POLL_MS = 5_000;
/** Espaço padrão entre consultas ao DataJud (um processo por vez, `AUTOMATION_DATAJUD_INTERVAL_MS`). Só usado antes de medir o ritmo real. */
export const DATAJUD_INTERVAL_MS = 30_000;

export const STATUS_TEXT: Record<Execucao["status"], string> = {
  RUNNING: "Em andamento",
  COMPLETED: "Concluída",
  PARTIAL: "Concluída parcialmente",
  FAILED: "Não concluída",
  INTERRUPTED: "Interrompida (reinício do sistema)",
};
export const ETAPA_TEXT = { DISCOVERY: "Buscando as publicações mais recentes no DJEN…", ANALYSIS: "Consultando o sigilo e analisando os prazos…", DONE: "Finalizada" } as const;
export const FALHA_TEXT: Record<string, string> = {
  DJEN_UNAVAILABLE: "O DJEN não respondeu. Tente novamente mais tarde.",
  DJEN_INCOMPLETE: "O DJEN respondeu de forma incompleta; só parte das publicações foi lida.",
  DATAJUD_RATE_LIMITED: "O DataJud limitou as consultas; o sigilo ficou não verificado nos demais processos.",
  INTERNAL_ERROR: "Erro interno durante a consulta.",
};

/**
 * Tempo restante estimado (ms) na análise: processos que faltam × ritmo. O ritmo é o medido na própria execução quando já há processo
 * analisado; antes disso, o intervalo padrão do DataJud. `null` quando não dá para estimar (fora da análise ou nada a analisar).
 */
export function remainingMs(run: Execucao, now: number = Date.now()): number | null {
  if (run.status !== "RUNNING" || run.etapa !== "ANALYSIS") return null;
  const left = run.processosEncontrados - run.processosAnalisados;
  if (left <= 0) return null;
  const started = run.iniciadoEm ? Date.parse(run.iniciadoEm) : NaN;
  const pace = run.processosAnalisados > 0 && Number.isFinite(started) ? Math.max((now - started) / run.processosAnalisados, 1_000) : DATAJUD_INTERVAL_MS;
  return left * pace;
}

export function formatRemaining(ms: number): string {
  const min = Math.ceil(ms / 60_000);
  return min <= 1 ? "menos de 1 minuto" : `cerca de ${min} minutos`;
}
