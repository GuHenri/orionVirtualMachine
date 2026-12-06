/**
 * Interruptores e limites da Análise Processual com IA (ADR 013, D-038, D-039). Os interruptores são desligados por padrão
 * e lidos só com `=== "true"`; os limites têm faixa válida e, fora dela, voltam ao padrão (nunca "sem limite").
 */
export type AiAnalysisRuntimeConfig = {
  /** Liga os endpoints (`AI_ANALYSIS_ENABLED=true`). Desligado: 403 `AI_ANALYSIS_DISABLED`. */
  apiEnabled: boolean;
  /**
   * Libera aprovar e publicar. SEPARADO de `apiEnabled`: o modelo atual não tem autorização por processo (só tenant +
   * capability) e a política de LGPD para teor real está pendente; por isso essas ações exigem decisão documentada
   * (mesmo raciocínio de `PRAZOS_REVIEW_ENABLED`, D-016).
   */
  reviewActionsEnabled: boolean;
  /**
   * Teto do contexto enviado ao provedor, em caracteres de texto das fontes (`AI_ANALYSIS_MAX_INPUT_CHARS`, padrão 30 mil,
   * cerca de 8 mil tokens). Acima dele a API recusa ANTES de chamar o provedor: protege a cota da camada gratuita.
   */
  maxInputChars: number;
  /** Movimentações do DataJud enviadas no contexto automático (`AI_ANALYSIS_MAX_MOVEMENTS`, padrão 40). */
  maxMovements: number;
  /** Análises com chamada ao provedor por escritório e por dia (`AI_ANALYSIS_DAILY_LIMIT`, padrão 50). */
  dailyAnalysesPerTenant: number;
  /** Tokens por escritório e por dia (`AI_ANALYSIS_DAILY_TOKENS`, padrão 300 mil). */
  dailyTokensPerTenant: number;
  /** Chamadas simultâneas ao provedor nesta instância (`AI_ANALYSIS_MAX_CONCURRENT`, padrão 2). */
  maxConcurrent: number;
  /** Chamadas ao provedor por minuto nesta instância (`AI_ANALYSIS_PER_MINUTE`, padrão 10; a camada gratuita aceita ~15). */
  callsPerMinute: number;
  /** Janela de reaproveitamento de análise idêntica, em horas (`AI_ANALYSIS_CACHE_HOURS`, padrão 24; 0 desliga). */
  cacheHours: number;
  /**
   * EXCEÇÃO LOCAL ao ADR 016 (D-044, decisão do responsável): com `AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO=true`, processo com
   * sigilo NÃO verificado (DataJud sem resposta) pode ir à IA. Segredo de justiça confirmado continua bloqueado sempre.
   * Desligado por padrão; nunca ligar em ambiente compartilhado ou produção.
   */
  allowUnverifiedSigilo: boolean;
};

export const DEFAULT_MAX_INPUT_CHARS = 30_000;

function intInRange(raw: string | undefined, min: number, max: number, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

export function loadAiAnalysisConfig(source: NodeJS.ProcessEnv = process.env): AiAnalysisRuntimeConfig {
  return {
    apiEnabled: source.AI_ANALYSIS_ENABLED === "true",
    reviewActionsEnabled: source.AI_ANALYSIS_REVIEW_ENABLED === "true",
    maxInputChars: intInRange(source.AI_ANALYSIS_MAX_INPUT_CHARS, 1_000, 200_000, DEFAULT_MAX_INPUT_CHARS),
    maxMovements: intInRange(source.AI_ANALYSIS_MAX_MOVEMENTS, 5, 200, 40),
    dailyAnalysesPerTenant: intInRange(source.AI_ANALYSIS_DAILY_LIMIT, 1, 10_000, 50),
    dailyTokensPerTenant: intInRange(source.AI_ANALYSIS_DAILY_TOKENS, 1_000, 100_000_000, 300_000),
    maxConcurrent: intInRange(source.AI_ANALYSIS_MAX_CONCURRENT, 1, 20, 2),
    callsPerMinute: intInRange(source.AI_ANALYSIS_PER_MINUTE, 1, 1_000, 10),
    cacheHours: intInRange(source.AI_ANALYSIS_CACHE_HOURS, 0, 720, 24),
    allowUnverifiedSigilo: source.AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO === "true",
  };
}
