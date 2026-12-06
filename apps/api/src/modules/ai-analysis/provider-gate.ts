/**
 * Portão das chamadas ao provedor de IA nesta instância (D-039): protege a camada gratuita do Gemini contra rajadas.
 *  - Concorrência: no máximo `maxConcurrent` chamadas simultâneas.
 *  - Vazão: no máximo `callsPerMinute` chamadas numa janela deslizante de 60 s (conta também as que falham).
 *  - Fusão: o MESMO pedido (escritório + hash do insumo) já em andamento não gera segunda chamada; quem chega depois recebe
 *    o mesmo resultado.
 * Em memória: vale para uma instância da API (o MVP roda uma). Várias instâncias exigiriam um contador compartilhado.
 */
export class ProviderGateError extends Error {
  constructor(
    readonly code: "LIMITE_DE_CONCORRENCIA" | "LIMITE_POR_MINUTO",
    readonly retryAfterSeconds: number,
  ) {
    super(code);
    this.name = "ProviderGateError";
  }
}

export class ProviderGate {
  private inFlight = 0;
  private calls: number[] = [];
  private readonly pending = new Map<string, Promise<unknown>>();

  constructor(
    private readonly limits: { maxConcurrent: number; callsPerMinute: number },
    private readonly now: () => number = Date.now,
  ) {}

  /** `joined` diz se o resultado veio de um pedido idêntico que já estava em andamento. */
  async run<T>(key: string, task: () => Promise<T>): Promise<{ value: T; joined: boolean }> {
    const same = this.pending.get(key) as Promise<T> | undefined;
    if (same) return { value: await same, joined: true };

    const t = this.now();
    this.calls = this.calls.filter((c) => t - c < 60_000);
    if (this.inFlight >= this.limits.maxConcurrent) throw new ProviderGateError("LIMITE_DE_CONCORRENCIA", 5);
    if (this.calls.length >= this.limits.callsPerMinute) {
      throw new ProviderGateError("LIMITE_POR_MINUTO", Math.max(1, Math.ceil((60_000 - (t - this.calls[0]!)) / 1000)));
    }

    this.inFlight += 1;
    this.calls.push(t);
    const promise = task().finally(() => {
      this.inFlight -= 1;
      this.pending.delete(key);
    });
    this.pending.set(key, promise);
    return { value: await promise, joined: false };
  }
}
