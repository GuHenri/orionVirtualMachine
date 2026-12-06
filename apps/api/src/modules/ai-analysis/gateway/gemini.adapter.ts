import type { AnalysisInput } from "@juridico-ia/contracts";
import {
  ADDRESSEE_POLES,
  AI_DEADLINE_CANDIDATE_STATUSES,
  ANALYSIS_IMPACTS,
  ANALYSIS_PRIORITIES,
  ANALYSIS_SOURCES,
  COMMAND_TYPES,
  PROCESS_STAGES,
  RISK_LEVELS,
  TRIAGE_STATUSES,
} from "@juridico-ia/contracts";
import type { GeminiConfig } from "./gemini.config";
import { ModelGatewayError, type ModelAnalysisResponse, type ProcessAnalysisModelPort } from "./model-gateway.port";
import { buildUserContent, PROMPT_VERSION, SYSTEM_INSTRUCTION } from "./prompt";

/**
 * Adaptador Gemini (API REST `generateContent`, `fetch` nativo; sem SDK).
 * - Chave só no cabeçalho `x-goog-api-key` (nunca na URL), lida de `GeminiConfig`.
 * - `systemInstruction` fixa separada do turno do usuário, que traz o teor delimitado/escapado (`prompt.ts`).
 * - `responseMimeType: application/json` + `responseSchema` reduzem saída fora de formato, mas NÃO substituem a validação
 *   estrita com zod/citações feita por quem chama (a saída do modelo é sempre tratada como não confiável).
 * - Erros viram `ModelGatewayError` com texto fixo: corpo de resposta, URL, prompt e chave nunca entram em mensagem/log.
 */
const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

type Schema = Record<string, unknown>;
const str = (extra: Schema = {}): Schema => ({ type: "STRING", ...extra });
const enumOf = (values: readonly string[]): Schema => ({ type: "STRING", enum: [...values] });
const arr = (items: Schema): Schema => ({ type: "ARRAY", items });
const obj = (properties: Record<string, Schema>, required: string[] = Object.keys(properties)): Schema => ({ type: "OBJECT", properties, required });

// Sem `sha256`: o bloco de dados não traz hash, e cada campo a menos é saída (e cota) a menos.
const citationSchema = obj({ source: enumOf(ANALYSIS_SOURCES), refId: str(), date: str() }, ["source", "refId"]);
const nullableObj = (properties: Record<string, Schema>): Schema => ({ ...obj(properties), nullable: true });

/** Subconjunto OpenAPI aceito pelo Gemini. Espelha `modelAnalysisOutputSchema`; a verdade continua sendo o zod. */
export const GEMINI_RESPONSE_SCHEMA: Schema = obj({
  processSummary: obj({
    overview: str(),
    stage: obj({ value: enumOf(PROCESS_STAGES), rationale: str(), citations: arr(citationSchema) }),
    currentSituation: str(),
    keyEvents: arr(obj({ date: str({ nullable: true }), description: str(), citations: arr(citationSchema) })),
    citations: arr(citationSchema),
  }),
  assistedSuggestions: obj({
    nextActions: arr(obj({ priority: enumOf(ANALYSIS_PRIORITIES), description: str(), rationale: str(), citations: arr(citationSchema) })),
    obligations: arr(
      obj({
        type: enumOf(COMMAND_TYPES),
        description: str(),
        addresseePole: enumOf(ADDRESSEE_POLES),
        applicability: enumOf(["NOT_VERIFIED"]),
        deadline: nullableObj({
          quantity: { type: "INTEGER" },
          unit: enumOf(["DIAS", "HORAS", "MESES", "ANOS"]),
          dayKind: enumOf(["UTEIS", "CORRIDOS", "NAO_INFORMADO"]),
          status: enumOf(AI_DEADLINE_CANDIDATE_STATUSES),
        }),
        citations: arr(citationSchema),
      }),
    ),
    risks: arr(obj({ level: enumOf(RISK_LEVELS), description: str(), citations: arr(citationSchema) })),
    triage: obj({
      status: enumOf(TRIAGE_STATUSES),
      priority: enumOf(ANALYSIS_PRIORITIES),
      impact: enumOf(ANALYSIS_IMPACTS),
      confidence: { type: "NUMBER" },
      rationale: str(),
      citations: arr(citationSchema),
    }),
  }),
  warnings: arr(str()),
  reviewReasons: arr(str()),
});

type GenerateContentResponse = {
  candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
  promptFeedback?: { blockReason?: string };
  /** Versão concreta que respondeu (o alias configurado pode apontar para versões diferentes ao longo do tempo). */
  modelVersion?: string;
  /** Tokens efetivamente cobrados pelo provedor (monitoramento de cota da camada gratuita). */
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; totalTokenCount?: number };
};

const count = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

/**
 * Espera antes de cada nova tentativa após falha passageira. Padrão: 2 novas tentativas (400 ms e 1,2 s).
 * Todas cabem no MESMO tempo limite total (`GeminiConfig.timeoutMs`): a espera é interrompida quando ele se esgota.
 */
const DEFAULT_RETRY_DELAYS_MS = [400, 1_200];
/** Só sobrecarga/instabilidade do provedor é repetida. 429 (cota), 504 (tempo), 4xx e resposta inválida não. */
const TRANSIENT_HTTP = new Set([500, 502, 503]);

export type GeminiAdapterOptions = { fetchImpl?: typeof fetch; baseUrl?: string; retryDelaysMs?: number[] };

function isTransient(err: unknown): boolean {
  // `httpStatus` ausente em MODEL_UNAVAILABLE = falha de rede (o pedido não chegou a ser respondido).
  return err instanceof ModelGatewayError && err.code === "MODEL_UNAVAILABLE" && (err.httpStatus === undefined || TRANSIENT_HTTP.has(err.httpStatus));
}

function waitOrTimeout(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new ModelGatewayError("MODEL_TIMEOUT"));
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ModelGatewayError("MODEL_TIMEOUT"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export class GeminiModelAdapter implements ProcessAnalysisModelPort {
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly retryDelaysMs: number[];

  constructor(
    private readonly config: GeminiConfig,
    options: GeminiAdapterOptions = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.baseUrl = options.baseUrl ?? BASE_URL;
    this.retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  }

  async analyze(input: AnalysisInput, signal?: AbortSignal): Promise<ModelAnalysisResponse> {
    const apiKey = this.config.apiKey();
    if (!apiKey) throw new ModelGatewayError("MODEL_NOT_CONFIGURED");

    const timeout = AbortSignal.timeout(this.config.timeoutMs);
    const abort = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: [{ role: "user", parts: [{ text: buildUserContent(input) }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: "application/json",
        responseSchema: GEMINI_RESPONSE_SCHEMA,
        // Teto da resposta (inclui o raciocínio em modelos que pensam): protege a cota da camada gratuita.
        maxOutputTokens: this.config.maxOutputTokens,
        ...(this.config.thinkingBudget === null ? {} : { thinkingConfig: { thinkingBudget: this.config.thinkingBudget } }),
      },
    });

    let res: Response;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await this.send(apiKey, body, abort);
        break;
      } catch (err) {
        const delay = this.retryDelaysMs[attempt];
        if (delay === undefined || !isTransient(err)) throw err;
        await waitOrTimeout(delay, abort);
      }
    }

    let payload: GenerateContentResponse;
    try {
      payload = (await res.json()) as GenerateContentResponse;
    } catch {
      throw new ModelGatewayError("MODEL_INVALID_OUTPUT");
    }
    if (payload.promptFeedback?.blockReason) throw new ModelGatewayError("MODEL_INVALID_OUTPUT");
    const candidate = payload.candidates?.[0];
    // Resposta cortada no teto de tokens: JSON incompleto. Código próprio para o ajuste de GEMINI_MAX_OUTPUT_TOKENS ser visível.
    if (candidate?.finishReason === "MAX_TOKENS") throw new ModelGatewayError("MODEL_OUTPUT_TRUNCATED");
    if (!candidate || (candidate.finishReason && candidate.finishReason !== "STOP")) throw new ModelGatewayError("MODEL_INVALID_OUTPUT");
    // Modelos com raciocínio podem devolver partes `thought`; só as partes de resposta formam o JSON.
    const text = (candidate.content?.parts ?? []).filter((p) => p.thought !== true).map((p) => p.text ?? "").join("");
    if (!text.trim()) throw new ModelGatewayError("MODEL_INVALID_OUTPUT");
    try {
      // Rastreabilidade (RNF06): grava a versão concreta informada pelo provedor; o alias configurado é só o fallback.
      // Mesmo limite da coluna `model_id` (CHECK 1..80): valor maior cai no fallback, nunca derruba o INSERT.
      const reported = typeof payload.modelVersion === "string" && /^[A-Za-z0-9._/-]{1,80}$/.test(payload.modelVersion) ? payload.modelVersion : null;
      const u = payload.usageMetadata;
      const usage = {
        promptTokens: count(u?.promptTokenCount),
        outputTokens: count(u?.candidatesTokenCount),
        thinkingTokens: count(u?.thoughtsTokenCount),
        totalTokens: count(u?.totalTokenCount),
      };
      return { raw: JSON.parse(text) as unknown, modelId: reported ?? this.config.model, promptVersion: PROMPT_VERSION, usage };
    } catch {
      throw new ModelGatewayError("MODEL_INVALID_OUTPUT");
    }
  }

  /** Uma chamada HTTP. Status de erro vira `ModelGatewayError` tipado (sem corpo, URL nem chave). */
  private async send(apiKey: string, body: string, signal: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/models/${encodeURIComponent(this.config.model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body,
        signal,
      });
    } catch (err) {
      if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) throw new ModelGatewayError("MODEL_TIMEOUT");
      throw new ModelGatewayError("MODEL_UNAVAILABLE");
    }

    if (res.status === 429) throw new ModelGatewayError("MODEL_RATE_LIMITED", "MODEL_RATE_LIMITED", 429);
    if (res.status === 408 || res.status === 504) throw new ModelGatewayError("MODEL_TIMEOUT", "MODEL_TIMEOUT", res.status);
    // Chave recusada (inválida, revogada ou sem permissão): configuração, não indisponibilidade do provedor (#72).
    if (res.status === 401 || res.status === 403) throw new ModelGatewayError("MODEL_NOT_CONFIGURED", "MODEL_NOT_CONFIGURED", res.status);
    if (!res.ok) throw new ModelGatewayError("MODEL_UNAVAILABLE", "MODEL_UNAVAILABLE", res.status);
    return res;
  }
}
