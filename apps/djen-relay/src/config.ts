/**
 * Configuração do relay DJEN. O padrão é SEMPRE o mock com dados sintéticos: o modo `real` só liga com o
 * reconhecimento explícito `DJEN_REAL_ACK`, que só deve ser preenchido depois da confirmação do CNJ.
 */
export type RelayConfig = {
  upstream: "mock" | "real";
  /** Base da API real (sem `/comunicacao`). */
  realBaseUrl: string;
  port: number;
  host: string;
  /** Requisições por janela repassadas à fonte (a fonte limita ~20); excedeu: 429 com Retry-After. */
  windowLimit: number;
  windowMs: number;
  timeoutMs: number;
};

export function loadRelayConfig(env: NodeJS.ProcessEnv = process.env): RelayConfig {
  const upstream = env.DJEN_UPSTREAM === "real" ? "real" : "mock";
  if (upstream === "real" && !env.DJEN_REAL_ACK?.trim()) {
    throw new Error("DJEN_UPSTREAM=real exige DJEN_REAL_ACK (confirmação de que o modelo é autorizado pelo CNJ).");
  }
  const int = (v: string | undefined, d: number, min: number, max: number) => {
    const n = Number(v);
    return v && Number.isInteger(n) && n >= min && n <= max ? n : d;
  };
  return {
    upstream,
    realBaseUrl: (env.DJEN_REAL_BASE_URL?.trim() || "https://comunicaapi.pje.jus.br/api/v1").replace(/\/+$/, ""),
    port: int(env.RELAY_PORT, 8080, 1, 65_535),
    host: env.RELAY_HOST?.trim() || "0.0.0.0",
    windowLimit: int(env.RELAY_WINDOW_LIMIT, 20, 1, 1_000),
    windowMs: int(env.RELAY_WINDOW_MS, 60_000, 1_000, 3_600_000),
    timeoutMs: int(env.RELAY_TIMEOUT_MS, 25_000, 1_000, 120_000),
  };
}
