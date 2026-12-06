import { DomainError } from "../errors";

/**
 * Prazo CONDICIONADO a evento futuro. A expectativa registra que o prazo AINDA NÃO COMEÇOU e qual evento o dispara; nunca
 * guarda data presumida. Só um evento COMPROVADO (fonte + referência + data) e CONFIRMADO POR PESSOA pode virar marco
 * inicial. Movimentação do DataJud é apenas INDÍCIO: não pode, por si, confirmar o evento nem ser o marco (D-025).
 */
export const CONDITION_KINDS = ["CALCULO_APRESENTADO", "JUNTADA_DOCUMENTO", "MANIFESTACAO_OUTRA_PARTE", "PERICIA_REALIZADA", "INTIMACAO_ESPECIFICA", "CIENCIA_EFETIVA", "OUTRO"] as const;
export type ConditionKind = (typeof CONDITION_KINDS)[number];

export const EXPECTATION_STATUSES = ["WAITING_EVENT", "EVENT_PROPOSED", "EVENT_CONFIRMED", "EXPIRED", "DISMISSED"] as const;
export type ExpectationStatus = (typeof EXPECTATION_STATUSES)[number];

export const EVIDENCE_KINDS = ["DJEN_PUBLICATION", "DATAJUD_MOVEMENT_INDICATION", "HUMAN_DECLARED"] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/** Marco que o texto indica para o início: a intimação posterior (comum: "intimem-se...") ou a própria data do evento. */
export type ExpectedMarco = "INTIMACAO_SUBSEQUENTE" | "DATA_DO_EVENTO" | "NAO_DETERMINADO";

export function detectConditionKind(conditionSentence: string): ConditionKind {
  const s = conditionSentence.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (/calculo|contadoria|liquidacao/.test(s)) return "CALCULO_APRESENTADO";
  if (/pericia|laudo|perito/.test(s)) return "PERICIA_REALIZADA";
  if (/manifestacao d[ao]s? (autor|reu|parte|exequente|executado|requerente|requerido)|resposta d[ao]|contestacao|impugnacao/.test(s)) return "MANIFESTACAO_OUTRA_PARTE";
  if (/ciencia|intimacao pessoal/.test(s)) return /ciencia/.test(s) ? "CIENCIA_EFETIVA" : "INTIMACAO_ESPECIFICA";
  if (/juntad|anexad|documento|comprovante/.test(s)) return "JUNTADA_DOCUMENTO";
  if (/intimacao/.test(s)) return "INTIMACAO_ESPECIFICA";
  return "OUTRO";
}

export function detectExpectedMarco(fullSentenceAfterCondition: string): ExpectedMarco {
  return /\bintim\w*(-se)?\b/.test(fullSentenceAfterCondition.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()) ? "INTIMACAO_SUBSEQUENTE" : "NAO_DETERMINADO";
}

const TRANSITIONS: Record<ExpectationStatus, ExpectationStatus[]> = {
  WAITING_EVENT: ["EVENT_PROPOSED", "EXPIRED", "DISMISSED"],
  EVENT_PROPOSED: ["EVENT_CONFIRMED", "WAITING_EVENT", "EXPIRED", "DISMISSED"],
  EVENT_CONFIRMED: [],
  EXPIRED: [],
  DISMISSED: [],
};

export type TransitionContext = { evidenceKind: EvidenceKind | null; evidenceRef: string | null; eventDate: string | null; confirmedByHuman: boolean };

export function assertExpectationTransition(from: ExpectationStatus, to: ExpectationStatus, ctx: TransitionContext): void {
  if (!TRANSITIONS[from].includes(to)) throw new DomainError("INVALID_TRANSITION", `expectativa ${from} -> ${to} não permitida`);
  if (to === "EVENT_PROPOSED" && (!ctx.evidenceKind || !ctx.evidenceRef)) throw new DomainError("EVIDENCE_REQUIRED", "proposta de evento exige fonte e referência da evidência");
  if (to === "EVENT_CONFIRMED") {
    if (!ctx.confirmedByHuman) throw new DomainError("HUMAN_REQUIRED", "o evento condicionante só pode ser confirmado por pessoa");
    if (!ctx.evidenceKind || !ctx.evidenceRef || !ctx.eventDate) throw new DomainError("EVIDENCE_REQUIRED", "evento confirmado exige fonte, referência e data comprovada");
    if (ctx.evidenceKind === "DATAJUD_MOVEMENT_INDICATION") throw new DomainError("DATAJUD_IS_INDICATION_ONLY", "movimentação do DataJud é indício e não pode ser o marco inicial; a pessoa deve declarar o evento com evidência própria");
  }
}

/**
 * CONDIÇÃO x MARCO. "Cálculo apresentado" (condição) NÃO é "intimação posterior realizada" (marco). Quando o texto diz
 * "apresentado o cálculo, intimem-se as partes para se manifestar em N dias", o prazo só passa a contar da intimação
 * POSTERIOR, que é outro evento, com data e evidência próprias. Comprovar a condição nunca inicia a contagem.
 */
export type MarcoEventKind = "INTIMACAO_POSTERIOR" | "DATA_DO_EVENTO";
export const CONDITION_STATUSES = ["NOT_VERIFIED", "EVIDENCE_PROPOSED", "CONFIRMED_BY_HUMAN"] as const;
export type ConditionStatus = (typeof CONDITION_STATUSES)[number];

/** Tipo de evento que pode ser marco para o marco esperado; `null` = marco ainda não determinado (só pessoa declara). */
export function marcoEventKindFor(expected: ExpectedMarco): MarcoEventKind | null {
  if (expected === "INTIMACAO_SUBSEQUENTE") return "INTIMACAO_POSTERIOR";
  if (expected === "DATA_DO_EVENTO") return "DATA_DO_EVENTO";
  return null;
}

/** A condição, comprovada ou não, jamais inicia a contagem (invariante; o banco também a garante por CHECK e trigger). */
export const CONDITION_STARTS_COUNT = false as const;

export type MaterializationInput = {
  status: ExpectationStatus;
  expectedMarco: ExpectedMarco;
  marcoEventKind: MarcoEventKind | null;
  evidenceKind: EvidenceKind | null;
  evidenceRef: string | null;
  eventDate: string | null;
  /** Estado da CONDIÇÃO: informativo; nunca substitui o marco. */
  conditionStatus?: ConditionStatus;
};

/**
 * O prazo só pode ser calculado quando existe MARCO juridicamente válido: o evento do tipo esperado (intimação posterior),
 * confirmado por pessoa, com evidência e data. Condição comprovada, sozinha, não basta.
 */
export function canMaterializeDeadline(e: MaterializationInput): { ok: boolean; reason: string } {
  if (e.status !== "EVENT_CONFIRMED") return { ok: false, reason: e.conditionStatus === "CONFIRMED_BY_HUMAN" ? "CONDICAO_COMPROVADA_MAS_MARCO_NAO_CONFIRMADO" : "EVENTO_NAO_CONFIRMADO" };
  if (!e.eventDate || !e.evidenceRef || !e.evidenceKind) return { ok: false, reason: "EVIDENCIA_INCOMPLETA" };
  if (e.evidenceKind === "DATAJUD_MOVEMENT_INDICATION") return { ok: false, reason: "DATAJUD_E_APENAS_INDICIO" };
  const expectedKind = marcoEventKindFor(e.expectedMarco);
  if (expectedKind !== null && e.marcoEventKind !== expectedKind) return { ok: false, reason: "EVENTO_NAO_E_O_MARCO_ESPERADO" };
  if (expectedKind === null && e.marcoEventKind === null) return { ok: false, reason: "MARCO_NAO_DETERMINADO" };
  return { ok: true, reason: "MARCO_COMPROVADO" };
}
