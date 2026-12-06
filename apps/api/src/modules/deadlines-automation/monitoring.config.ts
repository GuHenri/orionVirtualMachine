/**
 * Monitoramento contínuo de processos. Desligado por padrão (só o literal "true" liga) e SEMPRE condicionado à automação por OAB e aos
 * pré-requisitos dela (flags do módulo, laboratório, chave do DataJud, chaveiro): sem eles, falha fechada. Todos os intervalos são
 * configuráveis por ambiente e têm piso/teto, para um valor errado nunca martelar o DJEN/DataJud nem parar o monitoramento.
 */
export type MonitoringRuntimeConfig = {
  enabled: boolean;
  /** Liga sozinho a conta com inscrição ativa ao abrir o sistema, sem o clique do titular. Quem pausou continua pausado. */
  autoEnable: boolean;
  /** Frequência com que o laço confere o relógio no banco. A consulta só roda quando o intervalo da fonte venceu. */
  tickMs: number;
  djenIntervalMs: number;
  datajudIntervalMs: number;
  /** Dias reconsultados além da última varredura completa (publicações disponibilizadas com atraso). A deduplicação cobre a repetição. */
  djenOverlapDays: number;
  /** Janela da PRIMEIRA varredura (sem aviso: serve de linha de base para não notificar o que já existia). */
  baselineDays: number;
  djenPauseMs: number;
  /** Processos por rodada do DataJud e espaço entre consultas (uma por vez, para respeitar o limite). */
  datajudBatch: number;
  datajudPaceMs: number;
  /** Teto de processos reconsultados por escritório. */
  maxProcesses: number;
  /** Reserva de uma consulta em andamento; se a instância cair, outra assume depois deste prazo. */
  leaseMs: number;
  /** Espera após 429/erro do DataJud, para não insistir. */
  datajudBackoffMs: number;
};

const MIN = 60_000;
const int = (v: string | undefined, def: number, min: number, max: number): number => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

export function loadMonitoringConfig(source: NodeJS.ProcessEnv = process.env): MonitoringRuntimeConfig {
  const on = (k: string) => source[k] === "true";
  return {
    enabled:
      on("PROCESS_MONITORING_ENABLED") &&
      on("PRAZOS_AUTOMATION_ENABLED") &&
      on("PRAZOS_ENABLED") &&
      on("PRAZOS_LINKS_ENABLED") &&
      on("LEGAL_LAB_ENABLED") &&
      Boolean(source.DATAJUD_API_KEY?.trim()),
    autoEnable: on("PROCESS_MONITORING_AUTO_ENABLE"),
    tickMs: int(source.MONITOR_TICK_SECONDS, 60, 5, 600) * 1_000,
    djenIntervalMs: int(source.MONITOR_DJEN_INTERVAL_MIN, 15, 1, 1_440) * MIN,
    datajudIntervalMs: int(source.MONITOR_DATAJUD_INTERVAL_MIN, 360, 5, 10_080) * MIN,
    djenOverlapDays: int(source.MONITOR_DJEN_OVERLAP_DAYS, 2, 0, 14),
    baselineDays: int(source.MONITOR_BASELINE_DAYS, 7, 1, 30),
    djenPauseMs: int(source.AUTOMATION_DJEN_PAUSE_MS, 1_500, 0, 60_000),
    datajudBatch: int(source.MONITOR_DATAJUD_BATCH, 3, 1, 20),
    datajudPaceMs: int(source.AUTOMATION_DATAJUD_INTERVAL_MS, 30_000, 0, 300_000),
    maxProcesses: int(source.MONITOR_MAX_PROCESSES, 50, 1, 500),
    leaseMs: int(source.MONITOR_LEASE_MIN, 10, 1, 120) * MIN,
    datajudBackoffMs: int(source.MONITOR_DATAJUD_BACKOFF_MIN, 15, 1, 360) * MIN,
  };
}
