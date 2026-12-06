export type Clock = {
  now(): number;
  sleep(ms: number): Promise<void>;
};

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * Intervalo mínimo entre requisições a uma fonte: conta do FIM da anterior até o INÍCIO da próxima.
 * Não tenta descobrir limites da fonte; só garante que nunca há rajada.
 */
export class RequestPacer {
  private lastEndedAt: number | null = null;
  private notBefore = 0;

  constructor(
    private readonly minIntervalMs: number,
    private readonly clock: Clock,
  ) {}

  async wait(): Promise<void> {
    const holdRemaining = this.notBefore - this.clock.now();
    if (holdRemaining > 0) await this.clock.sleep(holdRemaining);
    if (this.lastEndedAt === null || this.minIntervalMs <= 0) return;
    const remaining = this.lastEndedAt + this.minIntervalMs - this.clock.now();
    if (remaining > 0) await this.clock.sleep(remaining);
  }

  /** A fonte pediu espera (Retry-After): nenhuma requisição antes de agora + `ms`. */
  holdFor(ms: number): void {
    this.notBefore = Math.max(this.notBefore, this.clock.now() + ms);
  }

  markDone(): void {
    this.lastEndedAt = this.clock.now();
  }
}

export type BreakerConfig = { failureThreshold: number; cooldownMs: number; maxCooldownMs: number };

/**
 * Disjuntor por falhas transitórias consecutivas. Ao abrir, a execução é pausada (persistido) por um período que
 * dobra a cada abertura seguida; qualquer resposta conclusiva fecha e zera. 429 abre de imediato.
 */
export class CircuitBreaker {
  private consecutive = 0;
  private level = 0;

  constructor(private readonly cfg: BreakerConfig) {}

  onSuccess(): void {
    this.consecutive = 0;
    this.level = 0;
  }

  onFailure(kind: "rate-limit" | "transient"): { open: false } | { open: true; cooldownMs: number } {
    this.consecutive += 1;
    if (kind !== "rate-limit" && this.consecutive < this.cfg.failureThreshold) return { open: false };
    this.consecutive = 0;
    this.level += 1;
    return { open: true, cooldownMs: Math.min(this.cfg.maxCooldownMs, this.cfg.cooldownMs * 2 ** (this.level - 1)) };
  }
}
