import { z } from "zod";
import { DEFAULT_COLLECTION_CONFIG, type CollectionConfig } from "./collection.orchestrator";

const int = (min: number, max: number, dflt: number) => z.coerce.number().int().min(min).max(max).default(dflt);

const schema = z.object({
  /** Interruptor do worker; desligado por padrão. Só ligar depois de aprovada a política de retenção. */
  WORKER_COLLECTION: z.string().optional(),
  /** Interruptor da API (criação de execuções); desligado por padrão. */
  COLLECTION_ENABLED: z.string().optional(),
  DATAJUD_MIN_INTERVAL_MS: int(0, 600_000, DEFAULT_COLLECTION_CONFIG.datajudMinIntervalMs),
  DJEN_MIN_INTERVAL_MS: int(0, 600_000, DEFAULT_COLLECTION_CONFIG.discoveryMinIntervalMs),
  COLLECTION_BREAKER_THRESHOLD: int(1, 20, DEFAULT_COLLECTION_CONFIG.breaker.failureThreshold),
  COLLECTION_BREAKER_COOLDOWN_MS: int(1_000, 3_600_000, DEFAULT_COLLECTION_CONFIG.breaker.cooldownMs),
  COLLECTION_BREAKER_MAX_COOLDOWN_MS: int(1_000, 86_400_000, DEFAULT_COLLECTION_CONFIG.breaker.maxCooldownMs),
  COLLECTION_ITEM_MAX_ATTEMPTS: int(1, 10, DEFAULT_COLLECTION_CONFIG.itemRetry.maxAttempts),
  COLLECTION_ITEM_RETRY_BASE_MS: int(1_000, 3_600_000, DEFAULT_COLLECTION_CONFIG.itemRetry.baseMs),
  COLLECTION_REFRESH_HOURS: int(1, 24 * 90, DEFAULT_COLLECTION_CONFIG.refreshHours),
  COLLECTION_ITEM_LEASE_SECONDS: int(60, 3_600, DEFAULT_COLLECTION_CONFIG.itemLeaseSeconds),
  COLLECTION_IDLE_MS: int(500, 600_000, 5_000),
  /** Sobreposição da janela de descoberta incremental, para cobrir publicações disponibilizadas com atraso. */
  COLLECTION_DISCOVERY_OVERLAP_DAYS: int(0, 60, 7),
});

export type CollectionRuntimeConfig = {
  workerEnabled: boolean;
  apiEnabled: boolean;
  idleMs: number;
  discoveryOverlapDays: number;
  collection: CollectionConfig;
};

/** Lê a configuração da coleta do ambiente. Valores inválidos falham na partida, nunca em silêncio. */
export function loadCollectionConfig(source: NodeJS.ProcessEnv = process.env): CollectionRuntimeConfig {
  const env = schema.parse(source);
  const d = DEFAULT_COLLECTION_CONFIG;
  return {
    workerEnabled: env.WORKER_COLLECTION === "1" || env.WORKER_COLLECTION === "true",
    apiEnabled: env.COLLECTION_ENABLED === "true",
    idleMs: env.COLLECTION_IDLE_MS,
    discoveryOverlapDays: env.COLLECTION_DISCOVERY_OVERLAP_DAYS,
    collection: {
      ...d,
      datajudMinIntervalMs: env.DATAJUD_MIN_INTERVAL_MS,
      discoveryMinIntervalMs: env.DJEN_MIN_INTERVAL_MS,
      breaker: {
        failureThreshold: env.COLLECTION_BREAKER_THRESHOLD,
        cooldownMs: env.COLLECTION_BREAKER_COOLDOWN_MS,
        maxCooldownMs: Math.max(env.COLLECTION_BREAKER_COOLDOWN_MS, env.COLLECTION_BREAKER_MAX_COOLDOWN_MS),
      },
      itemRetry: { ...d.itemRetry, maxAttempts: env.COLLECTION_ITEM_MAX_ATTEMPTS, baseMs: env.COLLECTION_ITEM_RETRY_BASE_MS },
      refreshHours: env.COLLECTION_REFRESH_HOURS,
      itemLeaseSeconds: env.COLLECTION_ITEM_LEASE_SECONDS,
    },
  };
}
