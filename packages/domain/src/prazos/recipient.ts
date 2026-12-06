/**
 * Classificação do DESTINATÁRIO de uma publicação por evidências. `CONFIRMED` significa APENAS "evidências consistentes de
 * destinatário": não prova habilitação nos autos, não confirma o prazo juridicamente e não substitui a conferência do
 * advogado. A presença da OAB na publicação NUNCA basta, e a declaração humana de polo NUNCA basta sozinha.
 *
 * O DJEN não liga cada advogado a um destinatário; por isso o polo do advogado só é determinável (a) por ser o único polo
 * entre os destinatários, ou (b) por prazo comum, e em ambos os casos ainda exige declaração humana concordante.
 * O significado dos códigos de polo (A, P, T) é uma SUPOSIÇÃO até confirmação na documentação oficial da API.
 */
export type Pole = "ATIVO" | "PASSIVO" | "TERCEIRO";
export type RecipientClass = "CONFIRMED" | "PROBABLE" | "UNIDENTIFIED" | "THIRD_PARTY" | "CONFLICTING";
export type TextAddressee = "ATIVO" | "PASSIVO" | "COMUM" | "DESCONHECIDO";

export type RecipientInput = {
  /** `null` = identidade monitorada não configurada (chave ausente/sem cadastro): nada pode ser concluído. */
  identityMatched: boolean | null;
  recipientPoles: Pole[];
  textAddressee: TextAddressee;
  declaredPole: Pole | null;
};

export type RecipientEvidence = {
  identityMatched: boolean | null;
  polePublicationDetermined: boolean;
  recipientPoleCount: number;
  declarationPresent: boolean;
  declarationConsistent: boolean | null;
  textAddressee: TextAddressee;
  /** A/P/T -> ativo/passivo/terceiro é suposição não verificada na documentação oficial. */
  poleCodeMappingUnverified: true;
};

export type RecipientAssessment = { class: RecipientClass; reasons: string[]; evidence: RecipientEvidence };

const CODE: Record<string, Pole> = { A: "ATIVO", P: "PASSIVO", T: "TERCEIRO" };
export function poleFromDjenCode(code: unknown): Pole | null {
  return typeof code === "string" ? (CODE[code.trim().toUpperCase()] ?? null) : null;
}

const ATIVO_RE = /\b(autor|autora|autores|exequente|exequentes|requerente|requerentes|embargante|embargantes|apelante|apelantes|agravante|agravantes|credor|credora)\b/;
// "ré" sem acento vira "re", igual à sigla RE (recurso extraordinário): só conta com artigo ou "parte" antes ("a re",
// "parte re") ou na forma "re(s)" dos modelos do PJe, que a sigla nunca usa.
const PASSIVO_RE = /\b(?:a|da|pela|parte) re\b|\b(?:as|das|pelas) res\b|\bre\(s\)|\b(reu|reus|requerido|requerida|requeridos|requeridas|executado|executada|executados|executadas|embargado|embargada|apelado|apelada|agravado|agravada|devedor|devedora)\b|parte\(s\)\s+requerid/;
const COMUM_RE = /prazo comum|\bas partes\b|ambas as partes|todas as partes|\bpartes intimad/;

/**
 * Dica de a quem a ORDEM se dirige, lida só nas frases que falam de intimação ou prazo (texto já normalizado, sem acentos).
 * É uma heurística: nunca define o destinatário sozinha.
 */
export function detectTextAddressee(normalized: string): TextAddressee {
  const sentences = normalized.split(/[.;!?]\s+/).filter((s) => /intim|prazo/.test(s));
  let ativo = false;
  let passivo = false;
  let comum = false;
  for (const s of sentences) {
    if (COMUM_RE.test(s)) comum = true;
    if (ATIVO_RE.test(s)) ativo = true;
    if (PASSIVO_RE.test(s)) passivo = true;
  }
  if (comum || (ativo && passivo)) return "COMUM";
  if (ativo) return "ATIVO";
  if (passivo) return "PASSIVO";
  return "DESCONHECIDO";
}

const opposite = (target: TextAddressee, pole: Pole | null) => (target === "ATIVO" && pole === "PASSIVO") || (target === "PASSIVO" && pole === "ATIVO");

export function assessRecipient(input: RecipientInput): RecipientAssessment {
  const poles = [...new Set(input.recipientPoles)];
  const single = poles.length === 1 ? poles[0]! : null;
  const comum = input.textAddressee === "COMUM";
  const evidence: RecipientEvidence = {
    identityMatched: input.identityMatched,
    polePublicationDetermined: single !== null || comum,
    recipientPoleCount: poles.length,
    declarationPresent: input.declaredPole !== null,
    declarationConsistent: input.declaredPole === null ? null : poles.includes(input.declaredPole),
    textAddressee: input.textAddressee,
    poleCodeMappingUnverified: true,
  };
  const done = (cls: RecipientClass, ...reasons: string[]): RecipientAssessment => ({ class: cls, reasons, evidence });

  if (input.identityMatched === null) return done("UNIDENTIFIED", "IDENTIDADE_MONITORADA_NAO_CONFIGURADA");
  if (!input.identityMatched) return done("UNIDENTIFIED", "ADVOGADO_MONITORADO_AUSENTE_NA_PUBLICACAO");
  if (poles.length === 0) return done("UNIDENTIFIED", "PUBLICACAO_SEM_DESTINATARIOS");
  if (input.declaredPole !== null && !poles.includes(input.declaredPole)) return done("CONFLICTING", "POLO_DECLARADO_AUSENTE_ENTRE_OS_DESTINATARIOS");

  const ourPole = input.declaredPole ?? single;
  if (!comum && opposite(input.textAddressee, ourPole)) return done("THIRD_PARTY", "TEXTO_DIRIGE_A_ORDEM_AO_POLO_OPOSTO");
  if (single === "TERCEIRO" && input.declaredPole !== "TERCEIRO") return done("THIRD_PARTY", "DESTINATARIOS_SAO_TERCEIROS");

  if (!evidence.polePublicationDetermined) {
    return input.declaredPole === null ? done("UNIDENTIFIED", "POLOS_MISTOS_SEM_DECLARACAO") : done("PROBABLE", "POLO_SO_PELA_DECLARACAO_HUMANA");
  }
  if (input.declaredPole === null) return done("PROBABLE", "SEM_DECLARACAO_HUMANA_DE_POLO");
  return done("CONFIRMED", "EVIDENCIAS_CONSISTENTES_DE_DESTINATARIO");
}
