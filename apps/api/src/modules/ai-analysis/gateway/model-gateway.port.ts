import type { AnalysisInput } from "@juridico-ia/contracts";

/**
 * Porta do Model Gateway da análise processual (ADR 005/013). Única costura entre o domínio e um provedor generativo.
 * Dois adaptadores reais: `GeminiModelAdapter` (produção) e `DeterministicFakeModelAdapter` (testes, sem rede).
 *
 * Contrato: devolve a saída BRUTA e NÃO CONFIÁVEL do modelo (`unknown`). Quem chama valida com
 * `validateModelAnalysis` (schema estrito + citações contra o insumo). O adaptador nunca persiste nem loga teor,
 * prompt, resposta ou chave.
 */
export type ModelGatewayErrorCode = "MODEL_RATE_LIMITED" | "MODEL_TIMEOUT" | "MODEL_UNAVAILABLE" | "MODEL_INVALID_OUTPUT" | "MODEL_OUTPUT_TRUNCATED" | "MODEL_NOT_CONFIGURED";

/** Erro tipado. A mensagem é sempre um texto fixo/código: nunca corpo de resposta, URL, teor ou credencial. */
export class ModelGatewayError extends Error {
  constructor(
    readonly code: ModelGatewayErrorCode,
    message: string = code,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = "ModelGatewayError";
  }
}

export type ModelAnalysisResponse = {
  /** Saída bruta do modelo já decodificada de JSON (ainda NÃO validada). */
  raw: unknown;
  modelId: string;
  promptVersion: string;
  /** Tokens informados pelo provedor; `null` quando ele não informa. Só números (nunca conteúdo). */
  usage?: ModelUsage;
};

export type ModelUsage = { promptTokens: number | null; outputTokens: number | null; thinkingTokens: number | null; totalTokens: number | null };

export interface ProcessAnalysisModelPort {
  analyze(input: AnalysisInput, signal?: AbortSignal): Promise<ModelAnalysisResponse>;
}

/** Token de injeção Nest da porta. */
export const PROCESS_ANALYSIS_MODEL = "PROCESS_ANALYSIS_MODEL";
