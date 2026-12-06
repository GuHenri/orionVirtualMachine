/**
 * Configuração do provedor Gemini. A chave vem só do ambiente (`GEMINI_API_KEY`), nunca do banco, do corpo da
 * requisição nem do código; `toJSON`/`toString` a ocultam para que log/serialização acidental não a exponha.
 */
export const DEFAULT_GEMINI_MODEL = "gemini-flash-lite-latest";
export const DEFAULT_GEMINI_TIMEOUT_MS = 60_000;
/** Teto da resposta. O JSON das duas seções cabe com folga em ~2 mil tokens; o teto evita gasto descontrolado na camada gratuita. */
export const DEFAULT_GEMINI_MAX_OUTPUT_TOKENS = 4_096;
const MAX_OUTPUT_TOKENS_RANGE = [256, 16_384] as const;
const THINKING_BUDGET_RANGE = [0, 8_192] as const;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 120_000;

export class GeminiConfig {
  constructor(
    private readonly key: string | null,
    readonly model: string,
    readonly timeoutMs: number,
    readonly maxOutputTokens: number = DEFAULT_GEMINI_MAX_OUTPUT_TOKENS,
    /** Orçamento de raciocínio (`thinkingConfig.thinkingBudget`). `null` = não enviar (padrão do modelo). */
    readonly thinkingBudget: number | null = null,
  ) {}

  get configured(): boolean {
    return this.key !== null;
  }

  /** Único ponto de leitura da chave: usado só ao montar o cabeçalho `x-goog-api-key`. */
  apiKey(): string | null {
    return this.key;
  }

  toJSON(): Record<string, unknown> {
    return { configured: this.configured, model: this.model, timeoutMs: this.timeoutMs, maxOutputTokens: this.maxOutputTokens, thinkingBudget: this.thinkingBudget };
  }

  toString(): string {
    return JSON.stringify(this.toJSON());
  }
}

export function loadGeminiConfig(source: NodeJS.ProcessEnv = process.env): GeminiConfig {
  const key = source.GEMINI_API_KEY?.trim();
  const model = source.GEMINI_MODEL?.trim();
  const rawTimeout = Number(source.GEMINI_TIMEOUT_MS);
  const timeout = Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.min(Math.max(Math.trunc(rawTimeout), MIN_TIMEOUT_MS), MAX_TIMEOUT_MS) : DEFAULT_GEMINI_TIMEOUT_MS;
  // Nome de modelo só com caracteres seguros (vai no caminho da URL).
  const safeModel = model && /^[A-Za-z0-9._-]{1,80}$/.test(model) ? model : DEFAULT_GEMINI_MODEL;
  const maxOutput = intInRange(source.GEMINI_MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS_RANGE) ?? DEFAULT_GEMINI_MAX_OUTPUT_TOKENS;
  const thinking = intInRange(source.GEMINI_THINKING_BUDGET, THINKING_BUDGET_RANGE);
  return new GeminiConfig(key ? key : null, safeModel, timeout, maxOutput, thinking);
}

/** Inteiro dentro da faixa; ausente ou inválido devolve `null` (quem chama aplica o padrão). */
function intInRange(raw: string | undefined, [min, max]: readonly [number, number]): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}
