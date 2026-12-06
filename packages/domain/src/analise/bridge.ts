import type { AnalysisCitation, AnalysisInput, AnalysisResult, AiDeadline } from "@juridico-ia/contracts";
import { DomainError } from "../errors";
import { calculateDeadline, type CalculationResult, type ValidationStatus } from "../prazos/engine";
import type { ForensicCalendar } from "../prazos/calendar";
import { scopeGuardReasons } from "../prazos/candidates";

/**
 * Ponte entre os prazos mencionados nas obrigações (extraídas pela IA) e o motor determinístico (`prazos/engine.ts`).
 * O modelo informa só quantidade/unidade/tipo de dia; a DATA vem exclusivamente do motor, a partir da disponibilização
 * (D0) da publicação DJEN citada pela obrigação e presente no insumo (nunca de uma data informada pelo modelo).
 * O resultado é sempre provisório: virar prazo exige `deadline:confirm` humano em `deadlines`.
 */
export type ProvisionalCalculation = {
  /** Índice da obrigação (em `assistedSuggestions.obligations`) cujo prazo foi calculado. */
  candidateIndex: number;
  status: ValidationStatus | "NOT_CALCULATED";
  reasons: string[];
  calculation: CalculationResult | null;
  provisional: true;
  requiresHumanConfirmation: true;
};

export function bridgeDeadlineCandidates(result: AnalysisResult, input: AnalysisInput, calendar: ForensicCalendar): ProvisionalCalculation[] {
  const obligations = result.assistedSuggestions?.obligations ?? [];
  return obligations.flatMap((o, candidateIndex) => (o.deadline ? [calculate(o.deadline, o.citations, candidateIndex, input, calendar)] : []));
}

function calculate(candidate: AiDeadline, citations: AnalysisCitation[], candidateIndex: number, input: AnalysisInput, calendar: ForensicCalendar): ProvisionalCalculation {
  const base = { candidateIndex, provisional: true as const, requiresHumanConfirmation: true as const };
  const skip = (reasons: string[]): ProvisionalCalculation => ({ ...base, status: "NOT_CALCULATED", reasons, calculation: null });

  const pub = citations
    .filter((c) => c.source === "djen")
    .map((c) => input.publications.find((p) => p.publicationRef === c.refId))
    .find((p) => p !== undefined);
  if (!pub) return skip(["SEM_PUBLICACAO_DJEN_CITADA"]);
  if (candidate.unit !== "DIAS") return skip([`UNIDADE_FORA_DO_ESCOPO:${candidate.unit}`]);
  if (candidate.dayKind === "CORRIDOS") return skip(["DIAS_CORRIDOS_EXIGEM_FUNDAMENTO_NORMATIVO"]);
  // Guardas do CPC (os mesmos do extrator): intimação pessoal, citação, edital, Domicílio, mandado, dobro e litisconsórcio
  // mudam o termo inicial ou a duração; nunca viram cálculo simples de DJEN. Fazenda/Defensoria/MP: calcula, mas exige revisão.
  const guards = scopeGuardReasons(pub.text ?? null, pub.communicationType ?? null);
  if (guards.unsupported.length > 0) return skip(guards.unsupported);

  try {
    const calculation = calculateDeadline(
      { tribunal: calendar.tribunal, regime: "CIVEL", channel: "DIARIO_ELETRONICO", availabilityDate: pub.availabilityDate, quantity: candidate.quantity, unit: "DIAS_UTEIS" },
      calendar,
    );
    const reasons = [...calculation.reasons, "ALVO_DO_PRAZO_NAO_VERIFICADO"];
    if (candidate.dayKind === "NAO_INFORMADO") reasons.push("UNIDADE_NAO_INFORMADA_PRESUMIDA_UTIL_ART_219");
    reasons.push(...guards.ambiguous);
    const status = guards.ambiguous.length > 0 && calculation.validationStatus === "SUGGESTED" ? "REQUIRES_REVIEW" : calculation.validationStatus;
    return { ...base, status, reasons, calculation };
  } catch (err) {
    if (err instanceof DomainError) return skip([err.code]);
    throw err;
  }
}
