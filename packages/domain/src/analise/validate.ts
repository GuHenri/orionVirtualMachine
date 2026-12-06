import {
  ANALYSIS_RESULT_FORMAT,
  modelAnalysisOutputSchema,
  type AnalysisCitation,
  type AnalysisInput,
  type AnalysisResult,
  type AssistedSuggestions,
  type ModelAnalysisOutput,
  type ProcessPole,
  type ProcessSummary,
  type SectionCheck,
} from "@juridico-ia/contracts";
import { DomainError } from "../errors";
import { buildSourceIndex, normalizeForMatch, normalizedCorpus, sourceKey, type SourceIndexEntry } from "./inputs";

/**
 * Validação da saída do modelo contra o INSUMO daquela requisição (ADR 005, OWASP LLM01/LLM05):
 *  - schema estrito (campo extra, `status`, prazo "confirmado" etc. invalidam a resposta inteira);
 *  - toda citação deve existir no conjunto de fontes fornecido (anti-citação fabricada), com data/hash coerentes;
 *  - o teor não pode ser copiado literalmente para o resultado (minimização, D-015/D-018);
 *  - as duas seções (Resumo Processual e Sugestões Assistidas) são julgadas SEPARADAMENTE: uma reprovada vira `null`
 *    e não derruba a outra. Só com as duas reprovadas o artefato é `SOURCE_INCOMPLETE`.
 */

export type ValidationOutcome = {
  status: "DRAFT" | "SOURCE_INCOMPLETE";
  result: AnalysisResult;
  /** Códigos de problema (nunca valores vindos do modelo). */
  issues: string[];
};

/**
 * Janela de cópia literal (caracteres seguidos iguais ao teor, após normalização).
 * - Campos narrativos (visão geral, situação, justificativas, riscos, avisos): 80, o canal clássico de exfiltração.
 * - Campos que DESCREVEM um ato ou uma ordem (obrigações, próximas ações, acontecimentos): 160. Repetir a ordem
 *   ("juntar aos autos o comprovante de recolhimento das custas...") é o jeito natural de descrevê-la; com 80, uma
 *   publicação comum derrubava a análise inteira (chamada real ao Gemini em 2026-11-30). Transcrição maior segue barrada.
 */
const NARRATIVE_WINDOW = 80;
const ORDER_WINDOW = 160;
const STEP = 10;

type Field = { text: string; window: number };
const narrative = (text: string): Field => ({ text, window: NARRATIVE_WINDOW });
const order = (text: string): Field => ({ text, window: ORDER_WINDOW });

const incomplete = (issues: string[]): SectionCheck => ({ status: "INCOMPLETE", issues: unique(issues) });
const OK: SectionCheck = { status: "OK", issues: [] };

export function sourceIncompleteResult(reasons: string[], warnings: string[] = [], representedPole: ProcessPole | null = null): AnalysisResult {
  return {
    format: ANALYSIS_RESULT_FORMAT,
    status: "SOURCE_INCOMPLETE",
    representedPole,
    processSummary: null,
    assistedSuggestions: null,
    sections: { processSummary: incomplete(reasons), assistedSuggestions: incomplete(reasons) },
    warnings: unique(warnings),
    reviewReasons: unique(["FONTES_INSUFICIENTES", ...reasons]),
  };
}

function unique(values: string[]): string[] {
  return [...new Set(values)].slice(0, 20);
}

function summaryParts(s: ProcessSummary): { citations: AnalysisCitation[]; fields: Field[] } {
  return {
    citations: [...s.citations, ...s.stage.citations, ...s.keyEvents.flatMap((e) => e.citations)],
    fields: [narrative(s.overview), narrative(s.stage.rationale), narrative(s.currentSituation), ...s.keyEvents.map((e) => order(e.description))],
  };
}

function suggestionParts(a: AssistedSuggestions): { citations: AnalysisCitation[]; fields: Field[] } {
  return {
    citations: [
      ...a.nextActions.flatMap((x) => x.citations),
      ...a.obligations.flatMap((x) => x.citations),
      ...a.risks.flatMap((x) => x.citations),
      ...a.triage.citations,
    ],
    fields: [
      ...a.nextActions.flatMap((x) => [order(x.description), narrative(x.rationale)]),
      ...a.obligations.map((x) => order(x.description)),
      ...a.risks.map((x) => narrative(x.description)),
      narrative(a.triage.rationale),
    ],
  };
}

function citationIssues(cites: AnalysisCitation[], index: Map<string, SourceIndexEntry>): string[] {
  const issues = new Set<string>();
  for (const c of cites) {
    const entry = index.get(sourceKey(c.source, c.refId));
    if (!entry) {
      issues.add("CITACAO_INEXISTENTE");
      continue;
    }
    if (c.date !== undefined && c.date !== entry.date) issues.add("CITACAO_DATA_DIVERGENTE");
    if (c.sha256 !== undefined && c.sha256 !== entry.sha256) issues.add("CITACAO_HASH_DIVERGENTE");
  }
  return [...issues];
}

function copies(fields: Field[], corpus: string): boolean {
  if (!corpus) return false;
  for (const { text, window } of fields) {
    const n = normalizeForMatch(text);
    for (let i = 0; i + window <= n.length; i += STEP) {
      if (corpus.includes(n.slice(i, i + window))) return true;
    }
  }
  return false;
}

/** Há cópia literal do teor de entrada em algum campo livre da saída (janela por campo)? */
export function copiesSourceText(out: ModelAnalysisOutput, input: AnalysisInput): boolean {
  const all = [...summaryParts(out.processSummary).fields, ...suggestionParts(out.assistedSuggestions).fields, ...out.warnings.map(narrative), ...out.reviewReasons.map(narrative)];
  return copies(all, normalizedCorpus(input));
}

const REVIEW_CODE = /^[A-Z][A-Z0-9_]{2,63}$/;

function dropInvalidReviewCodes(raw: unknown): { value: unknown; discarded: boolean } {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { reviewReasons?: unknown }).reviewReasons)) return { value: raw, discarded: false };
  const all = (raw as { reviewReasons: unknown[] }).reviewReasons;
  const kept = all.filter((r): r is string => typeof r === "string" && REVIEW_CODE.test(r)).slice(0, 20);
  return { value: { ...(raw as object), reviewReasons: kept }, discarded: kept.length !== all.length };
}

/** Motivos de revisão que o SISTEMA acrescenta às sugestões (nunca dependem do que o modelo diz de si mesmo). */
function suggestionReviewReasons(a: AssistedSuggestions): string[] {
  const deadlines = a.obligations.flatMap((o) => (o.deadline ? [o.deadline] : []));
  const reasons: string[] = [];
  if (deadlines.length > 1) reasons.push("MULTIPLOS_PRAZOS_MENCIONADOS");
  if (deadlines.some((d) => d.unit !== "DIAS")) reasons.push("PRAZO_FORA_DO_ESCOPO_DO_MOTOR");
  if (a.obligations.length > 0) reasons.push("APLICABILIDADE_AO_ESCRITORIO_NAO_VERIFICADA");
  return reasons;
}

/**
 * @throws DomainError `MODEL_OUTPUT_INVALID` se a saída não obedecer ao schema (falha fechada; só caminhos de campo, sem valores).
 */
export function validateModelAnalysis(raw: unknown, input: AnalysisInput, inheritedWarnings: string[] = []): ValidationOutcome {
  // `reviewReasons` é consultivo: item fora do formato de código é DESCARTADO (nunca persistido) em vez de derrubar a
  // análise inteira com 502. O canal de cópia continua fechado e o descarte fica registrado como motivo de revisão.
  const { value, discarded } = dropInvalidReviewCodes(raw);
  if (discarded) inheritedWarnings = [...inheritedWarnings, "MOTIVOS_DO_MODELO_DESCARTADOS"];
  const parsed = modelAnalysisOutputSchema.safeParse(value);
  if (!parsed.success) {
    const paths = [...new Set(parsed.error.issues.map((i) => i.path.join(".") || "(raiz)"))].slice(0, 5).join(", ");
    throw new DomainError("MODEL_OUTPUT_INVALID", `saída do modelo fora do schema (${paths})`);
  }
  const out = parsed.data;
  const index = buildSourceIndex(input);
  const corpus = normalizedCorpus(input);
  const representedPole = input.representedPole ?? null;

  const summary = summaryParts(out.processSummary);
  const suggestions = suggestionParts(out.assistedSuggestions);
  // Avisos e motivos pertencem às duas seções: cópia ali contamina as duas (canal de exfiltração por injeção indireta).
  const sharedCopy = copies([...out.warnings.map(narrative), ...out.reviewReasons.map(narrative)], corpus);

  const summaryIssues = citationIssues(summary.citations, index);
  if (out.processSummary.citations.length === 0) summaryIssues.push("RESUMO_SEM_FONTE");
  if (sharedCopy || copies(summary.fields, corpus)) summaryIssues.push("COPIA_LITERAL_DO_TEOR");

  const suggestionIssues = citationIssues(suggestions.citations, index);
  if (sharedCopy || copies(suggestions.fields, corpus)) suggestionIssues.push("COPIA_LITERAL_DO_TEOR");

  const issues = unique([...summaryIssues, ...suggestionIssues]);
  if (summaryIssues.length > 0 && suggestionIssues.length > 0) {
    const result = sourceIncompleteResult(issues, inheritedWarnings, representedPole);
    result.sections = { processSummary: incomplete(summaryIssues), assistedSuggestions: incomplete(suggestionIssues) };
    return { status: "SOURCE_INCOMPLETE", result, issues };
  }

  const summaryOk = summaryIssues.length === 0;
  const suggestionsOk = suggestionIssues.length === 0;
  const reviewReasons = ["REVISAO_HUMANA_OBRIGATORIA", ...out.reviewReasons];
  if (!summaryOk) reviewReasons.push("SECAO_INCOMPLETA:RESUMO_PROCESSUAL");
  if (!suggestionsOk) reviewReasons.push("SECAO_INCOMPLETA:SUGESTOES_ASSISTIDAS");
  if (suggestionsOk) reviewReasons.push(...suggestionReviewReasons(out.assistedSuggestions));
  if (!representedPole) reviewReasons.push("POLO_REPRESENTADO_NAO_INFORMADO");

  return {
    status: "DRAFT",
    issues,
    result: {
      format: ANALYSIS_RESULT_FORMAT,
      status: "DRAFT",
      representedPole,
      processSummary: summaryOk ? out.processSummary : null,
      assistedSuggestions: suggestionsOk ? out.assistedSuggestions : null,
      sections: { processSummary: summaryOk ? OK : incomplete(summaryIssues), assistedSuggestions: suggestionsOk ? OK : incomplete(suggestionIssues) },
      warnings: unique([...inheritedWarnings, ...out.warnings]),
      reviewReasons: unique(reviewReasons),
    },
  };
}
