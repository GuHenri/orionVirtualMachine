/**
 * Automação OAB → consulta → sugestões de prazo. Desligada por padrão (só o literal "true" liga) e SEMPRE condicionada às demais
 * flags do módulo: sem elas, falha fechada. A revisão de prazos (`PRAZOS_REVIEW_ENABLED`) continua independente e desligada.
 */
export type AutomationRuntimeConfig = {
  enabled: boolean;
  /** Pré-requisitos presentes (flags do módulo, laboratório e chave do DataJud). Nunca expõe valores. */
  prerequisitesMet: boolean;
  maxProcesses: number;
  windowDays: number;
  maxWindows: number;
  datajudIntervalMs: number;
  djenPauseMs: number;
};

const int = (v: string | undefined, def: number, min: number, max: number): number => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

export function loadAutomationConfig(source: NodeJS.ProcessEnv = process.env): AutomationRuntimeConfig {
  const on = (k: string) => source[k] === "true";
  return {
    enabled: on("PRAZOS_AUTOMATION_ENABLED"),
    prerequisitesMet: on("PRAZOS_ENABLED") && on("PRAZOS_LINKS_ENABLED") && on("LEGAL_LAB_ENABLED") && Boolean(source.DATAJUD_API_KEY?.trim()),
    maxProcesses: int(source.AUTOMATION_MAX_PROCESSES, 10, 1, 50),
    windowDays: int(source.AUTOMATION_WINDOW_DAYS, 7, 1, 30),
    maxWindows: int(source.AUTOMATION_MAX_WINDOWS, 12, 1, 60),
    datajudIntervalMs: int(source.AUTOMATION_DATAJUD_INTERVAL_MS, 30_000, 0, 300_000),
    djenPauseMs: int(source.AUTOMATION_DJEN_PAUSE_MS, 1_500, 0, 60_000),
  };
}
