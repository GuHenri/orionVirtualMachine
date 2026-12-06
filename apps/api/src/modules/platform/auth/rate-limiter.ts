import { createHash } from "node:crypto";

/**
 * Limitador de janela deslizante em memória (por processo). Chaves nunca carregam e-mail em claro (hash curto). Entradas
 * inexistentes e existentes contam igual, para não permitir enumeração pelo comportamento do limite. Em implantação com
 * várias instâncias o limite é por instância; o bloqueio progressivo de login (`locked_until`) é durável no banco.
 */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Registra a tentativa; devolve `retryAfterSeconds` se o limite foi excedido, ou null se permitida. */
  hit(scope: string, identifier: string, limit: number, windowMs: number): number | null {
    const key = `${scope}:${createHash("sha256").update(identifier).digest("hex").slice(0, 24)}`;
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((x) => t - x < windowMs);
    if (recent.length >= limit) {
      this.hits.set(key, recent);
      return Math.max(1, Math.ceil((windowMs - (t - recent[0]!)) / 1000));
    }
    recent.push(t);
    this.hits.set(key, recent);
    if (this.hits.size > 20_000) this.prune(windowMs);
    return null;
  }

  private prune(windowMs: number): void {
    const t = this.now();
    for (const [k, v] of this.hits) if (v.every((x) => t - x >= windowMs)) this.hits.delete(k);
  }
}
