import { z } from "zod";

export type LabConfig = {
  enabled: boolean;
  datajudApiKey?: string;
  datajudUrl: string;
  datajudTimeoutMs: number;
  jurisprudenciaUrl: string;
  jurisprudenciaTimeoutMs: number;
  djenUrl: string;
  djenTimeoutMs: number;
  maxRetries: number;
  /** Novas consultas do DataJud quando a resposta vem incompleta (partição rejeitada, 429, timeout). */
  datajudIncompleteRetries?: number;
  /** Espera-base entre reconsultas; cresce de forma exponencial com jitter. */
  datajudRetryDelayMs?: number;
  /** Orçamento TOTAL de tempo por processo (todas as requisições, esperas e reconsultas). Ausente = sem orçamento. */
  datajudTotalBudgetMs?: number;
  /** Maior `Retry-After` aceito como espera dentro de uma consulta; acima disso a consulta termina e o agendador espera. */
  datajudMaxRetryAfterWaitMs?: number;
};

const schema = z.object({
  LEGAL_LAB_ENABLED: z.string().optional(),
  DATAJUD_API_KEY: z.string().optional(),
  DATAJUD_URL: z.string().url().default("https://api-publica.datajud.cnj.jus.br/api_publica_tjdft/_search"),
  DATAJUD_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(60_000),
  TJDFT_JURIS_URL: z.string().url().default("https://jurisdf.tjdft.jus.br/api/v1/pesquisa"),
  TJDFT_JURIS_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
  DJEN_URL: z.string().url().default("https://comunicaapi.pje.jus.br/api/v1/comunicacao"),
  DJEN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
  LEGAL_LAB_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(1),
  DATAJUD_INCOMPLETE_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  DATAJUD_RETRY_DELAY_MS: z.coerce.number().int().min(0).max(60_000).default(4_000),
  DATAJUD_TOTAL_BUDGET_MS: z.coerce.number().int().min(10_000).max(600_000).default(180_000),
  DATAJUD_MAX_RETRY_AFTER_WAIT_MS: z.coerce.number().int().min(0).max(120_000).default(30_000),
});

/** Laboratório de integrações: desligado por padrão (premissa de dev sem provedores externos). */
export function loadLabConfig(source: NodeJS.ProcessEnv = process.env): LabConfig {
  const env = schema.parse(source);
  return {
    enabled: env.LEGAL_LAB_ENABLED === "true",
    datajudApiKey: env.DATAJUD_API_KEY?.trim() || undefined,
    datajudUrl: env.DATAJUD_URL,
    datajudTimeoutMs: env.DATAJUD_TIMEOUT_MS,
    jurisprudenciaUrl: env.TJDFT_JURIS_URL,
    jurisprudenciaTimeoutMs: env.TJDFT_JURIS_TIMEOUT_MS,
    djenUrl: env.DJEN_URL,
    djenTimeoutMs: env.DJEN_TIMEOUT_MS,
    maxRetries: env.LEGAL_LAB_MAX_RETRIES,
    datajudIncompleteRetries: env.DATAJUD_INCOMPLETE_RETRIES,
    datajudRetryDelayMs: env.DATAJUD_RETRY_DELAY_MS,
    datajudTotalBudgetMs: env.DATAJUD_TOTAL_BUDGET_MS,
    datajudMaxRetryAfterWaitMs: env.DATAJUD_MAX_RETRY_AFTER_WAIT_MS,
  };
}
