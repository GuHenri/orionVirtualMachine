import { createHash } from "node:crypto";
import { DomainError } from "../errors";
import { toCivilDate } from "./civil-date";
import { classifyAct, type ActKind } from "./acts";
import type { CommunicationChannel, DeadlineUnit } from "./engine";
import { detectConditionKind, detectExpectedMarco, type ConditionKind, type ExpectedMarco } from "./expectations";
import { assessRecipient, detectTextAddressee, poleFromDjenCode, type Pole, type RecipientAssessment } from "./recipient";
import { automaticNoticesFor, buildNotice, type InformativeNotice } from "./rules-catalog";

/**
 * Identificação de CANDIDATOS a prazo em publicações, por regras textuais verificáveis (sem IA, sem rede).
 * O texto de uma publicação é entrada NÃO CONFIÁVEL: só é lido, nunca executado nem interpolado em SQL/prompt.
 *
 * Garantias:
 *  - Um candidato nunca é um prazo. Mesmo `EXPLICIT_DURATION` só diz que há UMA duração explícita junto de um verbo de
 *    ato processual; o texto não prova a quem o prazo se dirige, então `applicability` é sempre `NOT_VERIFIED` e o
 *    resultado sempre exige revisão humana.
 *  - A presença de "5 dias"/"15 dias" NÃO basta: exige pista de prazo + verbo de ato, sem contexto negativo
 *    (decurso, prescrição, multa, pena…), sem ambiguidade e sem regra fora do escopo.
 *  - Nada do teor é devolvido por padrão (minimização/LGPD): só contagens, regra, hash e motivos. O trecho só sai se
 *    `includeExcerpt` for pedido explicitamente e NUNCA deve ser persistido sem decisão de retenção.
 */
export const EXTRACTOR_VERSION = "prazos-extractor@1.1.0";

export type DeadlineCandidateStatus = "POTENTIAL" | "EXPLICIT_DURATION" | "REQUIRES_REVIEW" | "NO_DEADLINE_IDENTIFIED" | "UNSUPPORTED_RULE";
export type Confidentiality = "PUBLIC" | "RESTRICTED" | "UNKNOWN";

export type PublicationInput = {
  /** Identificador da comunicação na fonte oficial (DJEN). */
  publicationRef: string;
  /** Número CNJ do processo (somente dígitos). */
  processNumber: string;
  /** Disponibilização (D0): data civil ou instante ISO. */
  availabilityDate: string;
  communicationType: string | null;
  text: string | null;
  /** Origem do processo: sigilo RF09. `RESTRICTED` impede a análise do teor (falha fechada). */
  confidentiality?: Confidentiality;
  /** Só para depuração local; o trecho NUNCA deve ser persistido. */
  includeExcerpt?: boolean;
  /** `tipoDocumento` da fonte (Sentença, Decisão, Despacho, Ementa...). Só descreve o ato; não gera prazo. */
  documentType?: string | null;
  /** Códigos de polo dos destinatários informados pela fonte (A, P, T). Nunca nomes. */
  recipientPoles?: string[];
  /** Resultado da correspondência da identidade monitorada (HMAC): `null` = identidade não configurada. */
  monitoredAdvocateMatched?: boolean | null;
  /** Polo declarado por pessoa para este processo (HUMAN). Não prova habilitação. */
  declaredPole?: Pole | null;
};

export type ExtractedDuration = {
  quantity: number;
  unit: "DIAS" | "HORAS" | "MESES" | "ANOS";
  dayKind: "UTEIS" | "CORRIDOS" | "NAO_INFORMADO";
  numericAndWrittenAgree: boolean;
  hasPrazoLead: boolean;
  hasActVerb: boolean;
  negativeContext: boolean;
  /** Tipo do evento condicionante quando a duração é condicionada. */
  conditionKind: ConditionKind | null;
  /** A duração depende de um evento futuro ("Apresentado o cálculo, intimem-se... em 5 dias"): não conta da disponibilização. */
  conditionalOnEvent: boolean;
  /** Posição da duração no texto normalizado (só para janelas de contexto; nunca persistida). */
  position: number;
};

export type DeadlineCandidate = {
  status: DeadlineCandidateStatus;
  /** Regra aplicada (idempotência: publicação + processo + regra). */
  ruleId: string;
  extractorVersion: string;
  publicationRef: string;
  processNumber: string;
  availabilityDate: string;
  /** SHA-256 do teor normalizado; permite detectar republicação sem guardar o teor. */
  textSha256: string | null;
  durations: ExtractedDuration[];
  reviewReasons: string[];
  /** Sempre `NOT_VERIFIED`: o teor não prova que o prazo se aplica ao advogado do escritório. */
  applicability: "NOT_VERIFIED";
  /** Entrada sugerida ao motor, só para `EXPLICIT_DURATION` (ainda exige revisão). */
  proposedCalculation: { quantity: number; unit: DeadlineUnit; channel: CommunicationChannel } | null;
  excerpt?: string;
  /** Tipo do ato (descritivo). */
  act: ActKind;
  /** Classificação do destinatário por evidências (nunca prova habilitação nem confirma o prazo). */
  recipient: RecipientAssessment;
  /** Avisos informativos do catálogo (janela potencial condicionada; nunca vencimento). */
  notices: InformativeNotice[];
  /** Prazo condicionado a evento futuro: ainda NÃO começou; nenhuma data presumida. */
  expectation: { conditionKind: ConditionKind; expectedMarco: ExpectedMarco } | null;
};

type CoreCandidate = Omit<DeadlineCandidate, "act" | "recipient" | "notices" | "expectation">;

const WORD_NUMBERS: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
  treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30,
  quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90, cem: 100,
};
const UNITS = "(?:um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove)";
const WORD = `(?:(?:vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa)(?: e ${UNITS})?|${Object.keys(WORD_NUMBERS).join("|")})`;
const UNIT = "(dias|dia|horas|hora|meses|mes|anos|ano)";
const KIND = "(?:\\s+(uteis|corridos))?";
const RE_DIGIT_FIRST = new RegExp(`\\b(\\d{1,3})\\s*(?:\\((${WORD})\\)\\s*)?${UNIT}\\b${KIND}`, "g");
const RE_WORD_FIRST = new RegExp(`\\b(${WORD})\\s*(?:\\((\\d{1,3})\\)\\s*)?${UNIT}\\b${KIND}`, "g");

const PRAZO_LEAD = /(prazo( legal| comum| sucessivo| improrrogavel)?( de| para| em)?:?|dentro d[eo]|no lapso de|no interregno de|\bem|\bate)\s*$/;
const ACT_VERBS = /(manifest|emend|\bjunt|apresent|recolh|comprov|cumpr|impugn|contest|recorr|replic|esclarec|regulariz|pagament|pagar|deposit|inform|justific|requer|especific|aditar|complement|retirar|providenci|corrig|sanar|indicar|dizer)/;
const NEGATIVE = /(decorr\w*|transcorr\w*|escoa\w*|findo|decurso|dias-multa|reclusao|detencao|(?<!sob )\bpena\b|\bha mais de|\bha \d|\bja (?:decorr|transcorr|passaram|se passaram|\d))/;
/** Palavras de ASSUNTO: só vetam sem expressão de prazo + verbo de ato ("no prazo de 15 dias, manifestem-se sobre a prescrição" é prazo). */
const NEGATIVE_TOPIC = /(prescri|decaden|validade|vigencia|carencia)/;
/** Início de frase que condiciona a ordem a um evento futuro. */
const CONDITIONAL_START = /^\W*(apresentad|efetivad|realizad|cumprid|juntad|concluid|transitad|com a juntada|apos\b|assim que|tao logo|logo que|quando\b|caso\b|se (?:houver|nao|for|ocorrer)|oportunamente)/;
/** Multa/astreinte logo antes da duração ("multa diária de R$ X por 30 dias"): é período de incidência, não prazo. */
const NEGATIVE_BEFORE = /(multa|astreinte)[^.]{0,50}$/;
const CUE = /(\bprazo|manifest\w*|emend\w*|sob pena|especifi\w+ prov|\bintim\w+ .{0,60}\bpara\b)/;
const UNSUPPORTED_TEXT: [RegExp, string][] = [
  [/intimacao pessoal|intime-se pessoalmente|intimado pessoalmente|intimacao por carga|\bcarga\b dos autos/, "INTIMACAO_PESSOAL"],
  [/\bcite-se|\bcitacao|\bcitado\b/, "CITACAO"],
  [/\bedital|\beditais/, "EDITAL"],
  [/domicilio judicial|domicilio eletronico/, "DOMICILIO_JUDICIAL"],
  [/mandado de|oficial de justica/, "MANDADO"],
  [/prazo em dobro|em dobro|\bdobra (?:legal|do prazo)|\bdobro legal/, "PRAZO_EM_DOBRO"],
  [/litisconsor/, "LITISCONSORCIO"],
];
const AMBIGUOUS_TEXT: [RegExp, string][] = [[/fazenda publica|defensoria publica|ministerio publico|procuradoria/, "MENCAO_FAZENDA_DEFENSORIA_MP"]];

const COMBINING: Record<string, string> = { acute: "́", grave: "̀", circ: "̂", tilde: "̃", cedil: "̧", uml: "̈" };

/** Publicações podem vir como HTML codificado ("intima&ccedil;&atilde;o"): sem decodificar, as regras de acento não enxergam o texto. */
function decodeMarkup(t: string): string {
  return t
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&(?:#39|apos);/gi, "'")
    .replace(/&([a-z])(acute|grave|circ|tilde|cedil|uml);/gi, (_m, l: string, k: string) => (l + COMBINING[k.toLowerCase()]!).normalize("NFC"))
    .replace(/&#(\d{1,6});/g, (_m, d: string) => String.fromCodePoint(Math.min(Number(d), 0x10ffff)))
    .replace(/&amp;/gi, "&");
}

function normalize(raw: string): string {
  const text = decodeMarkup(raw);
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Guardas de escopo do CPC sobre um texto inteiro (sem posição de duração): usados por quem NÃO passa pelo extrator,
 * como a ponte da análise com IA. Conservador: qualquer menção fora do escopo bloqueia o cálculo simples de DJEN.
 */
export function scopeGuardReasons(text: string | null, communicationType: string | null = null): { unsupported: string[]; ambiguous: string[] } {
  const norm = normalize(text ?? "");
  const type = normalize(communicationType ?? "");
  return {
    // No TIPO da comunicação a regra se aplica; só no texto é menção (ex.: "mandado de segurança", "restituição em dobro"):
    // ambos bloqueiam o cálculo simples, mas o código diz ao advogado qual é o caso (mesma semântica do extrator).
    unsupported: UNSUPPORTED_TEXT.filter(([re]) => re.test(type) || re.test(norm)).map(([re, why]) => (re.test(type) ? `REGRA_FORA_DO_ESCOPO:${why}` : `MENCAO_REGRA_FORA_DO_ESCOPO:${why}`)),
    ambiguous: AMBIGUOUS_TEXT.filter(([re]) => re.test(type) || re.test(norm)).map(([, why]) => why),
  };
}

function wordToNumber(word: string): number | null {
  const parts = word.split(" e ");
  let total = 0;
  for (const p of parts) {
    const n = WORD_NUMBERS[p];
    if (n === undefined) return null;
    total += n;
  }
  return total;
}

function unitOf(raw: string): ExtractedDuration["unit"] {
  if (raw.startsWith("dia")) return "DIAS";
  if (raw.startsWith("hora")) return "HORAS";
  if (raw.startsWith("m")) return "MESES";
  return "ANOS";
}

function judge(norm: string, start: number, end: number, base: Pick<ExtractedDuration, "quantity" | "unit" | "dayKind" | "numericAndWrittenAgree">): ExtractedDuration {
  const before = norm.slice(Math.max(0, start - 90), start);
  const after = norm.slice(end, end + 90);
  const near = norm.slice(Math.max(0, start - 70), end + 50);
  const hasPrazoLead = PRAZO_LEAD.test(before.slice(-28));
  const hasActVerb = ACT_VERBS.test(before + " " + after);
  const sentence = norm.slice(Math.max(0, start - 250), start).split(/[.;!?]\s+/).pop() ?? "";
  return {
    ...base,
    hasPrazoLead,
    hasActVerb,
    negativeContext: NEGATIVE.test(near) || NEGATIVE_BEFORE.test(before.slice(-70)) || (NEGATIVE_TOPIC.test(near) && !(hasPrazoLead && hasActVerb)),
    conditionalOnEvent: CONDITIONAL_START.test(sentence),
    conditionKind: CONDITIONAL_START.test(sentence) ? detectConditionKind(sentence) : null,
    position: start,
  };
}

export function extractDurations(normalized: string): ExtractedDuration[] {
  const found: { start: number; end: number; d: ExtractedDuration }[] = [];
  for (const m of normalized.matchAll(RE_DIGIT_FIRST)) {
    const start = m.index!;
    const end = start + m[0].length;
    const digits = Number(m[1]);
    const written = m[2] ? wordToNumber(m[2]) : null;
    found.push({ start, end, d: judge(normalized, start, end, { quantity: digits, unit: unitOf(m[3]!), dayKind: m[4] === "uteis" ? "UTEIS" : m[4] === "corridos" ? "CORRIDOS" : "NAO_INFORMADO", numericAndWrittenAgree: written === null || written === digits }) });
  }
  for (const m of normalized.matchAll(RE_WORD_FIRST)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (found.some((f) => start < f.end && end > f.start)) continue;
    const written = wordToNumber(m[1]!);
    if (written === null) continue;
    const digits = m[2] ? Number(m[2]) : null;
    found.push({ start, end, d: judge(normalized, start, end, { quantity: written, unit: unitOf(m[3]!), dayKind: m[4] === "uteis" ? "UTEIS" : m[4] === "corridos" ? "CORRIDOS" : "NAO_INFORMADO", numericAndWrittenAgree: digits === null || digits === written }) });
  }
  return found.sort((a, b) => a.start - b.start).map((f) => f.d);
}

/**
 * Analisa uma publicação e devolve UM candidato (ou `NO_DEADLINE_IDENTIFIED`). Nunca calcula vencimento: o cálculo é do
 * motor e só roda sobre candidatos `EXPLICIT_DURATION`, ainda sujeitos a revisão.
 */
function identifyCore(input: PublicationInput): CoreCandidate {
  if (!/^\d{1,25}$/.test(input.processNumber)) throw new DomainError("INVALID_INPUT", "número do processo deve conter só dígitos (até 25)");
  if (!input.publicationRef.trim()) throw new DomainError("INVALID_INPUT", "publicationRef obrigatório");
  const availabilityDate = toCivilDate(input.availabilityDate);
  const base = { extractorVersion: EXTRACTOR_VERSION, publicationRef: input.publicationRef, processNumber: input.processNumber, availabilityDate, applicability: "NOT_VERIFIED" as const, proposedCalculation: null };
  const make = (status: DeadlineCandidateStatus, ruleId: string, extra: Partial<CoreCandidate> = {}): CoreCandidate => ({
    ...base, status, ruleId, textSha256: null, durations: [], reviewReasons: [], ...extra,
  });

  if (input.confidentiality === "RESTRICTED") {
    return make("REQUIRES_REVIEW", "SIGILO_TEOR_NAO_ANALISADO", { reviewReasons: ["SEGREDO_DE_JUSTICA_RF09"] });
  }
  if (!input.text || !input.text.trim()) return make("NO_DEADLINE_IDENTIFIED", "SEM_TEOR", { reviewReasons: [] });

  const norm = normalize(input.text);
  const textSha256 = createHash("sha256").update(norm).digest("hex");
  const type = normalize(input.communicationType ?? "");
  const reasons: string[] = [];
  if (input.confidentiality !== "PUBLIC") reasons.push("SIGILO_NAO_VERIFICADO");
  const finish = (status: DeadlineCandidateStatus, ruleId: string, durations: ExtractedDuration[], extra: Partial<CoreCandidate> = {}): CoreCandidate => {
    const c = make(status, ruleId, { textSha256, durations, reviewReasons: [...new Set([...reasons, ...(extra.reviewReasons ?? [])])], ...extra });
    c.reviewReasons = [...new Set([...reasons, ...(extra.reviewReasons ?? [])])];
    if (input.includeExcerpt) c.excerpt = input.text!.trim().slice(0, 240);
    return c;
  };

  if (/lista de distribuicao/.test(type)) return finish("NO_DEADLINE_IDENTIFIED", "TIPO_SEM_PRAZO", []);
  const durations = extractDurations(norm);
  const usable = durations.filter((d) => !d.negativeContext);
  // Regra fora do escopo só vale quando está no TIPO da comunicação ou PERTO da duração; menção solta no histórico
  // do processo ("o réu foi citado...") fica registrada, mas não define a regra aplicável.
  for (const [re, why] of UNSUPPORTED_TEXT) {
    const inType = re.test(type);
    const nearDuration = usable.some((d) => re.test(norm.slice(Math.max(0, d.position - 250), d.position + 250)));
    if (inType || nearDuration) reasons.push(`REGRA_FORA_DO_ESCOPO:${why}`);
    else if (re.test(norm)) reasons.push(`MENCAO_REGRA_FORA_DO_ESCOPO:${why}`);
  }
  const unsupported = reasons.some((r) => r.startsWith("REGRA_FORA_DO_ESCOPO"));
  for (const [re, why] of AMBIGUOUS_TEXT) if (re.test(norm)) reasons.push(why);
  const cue = CUE.test(norm);
  if (usable.some((d) => d.conditionalOnEvent)) reasons.push("PRAZO_CONDICIONADO_A_EVENTO");

  if (unsupported && (usable.length > 0 || cue)) {
    return finish("UNSUPPORTED_RULE", "REGRA_FORA_DO_ESCOPO", durations);
  }
  if (usable.length === 0) {
    return durations.length > 0 || cue
      ? finish(durations.length > 0 ? "REQUIRES_REVIEW" : "POTENTIAL", durations.length > 0 ? "DURACAO_SO_EM_CONTEXTO_NAO_PRAZAL" : "PISTA_SEM_DURACAO", durations, {
          reviewReasons: durations.length > 0 ? ["DURACAO_EM_CONTEXTO_NAO_PRAZAL"] : ["PISTA_DE_PRAZO_SEM_DURACAO_EXPLICITA"],
        })
      : finish("NO_DEADLINE_IDENTIFIED", "NENHUM_INDICIO", []);
  }
  if (usable.length > 1) {
    return finish("REQUIRES_REVIEW", "MULTIPLAS_DURACOES", durations, { reviewReasons: ["MAIS_DE_UMA_DURACAO"] });
  }
  const d = usable[0]!;
  const why: string[] = ["ALVO_DO_PRAZO_NAO_VERIFICADO"];
  if (d.unit !== "DIAS") why.push(`UNIDADE_FORA_DO_ESCOPO:${d.unit}`);
  if (d.dayKind === "CORRIDOS") why.push("DIAS_CORRIDOS_EXPLICITOS");
  if (!d.numericAndWrittenAgree) why.push("NUMERO_E_EXTENSO_DIVERGEM");
  if (!d.hasPrazoLead) why.push("SEM_EXPRESSAO_DE_PRAZO");
  if (!d.hasActVerb) why.push("SEM_VERBO_DE_ATO_PROCESSUAL");
  if (d.quantity < 1 || d.quantity > 90) why.push("QUANTIDADE_INCOMUM");
  if (reasons.includes("MENCAO_FAZENDA_DEFENSORIA_MP")) why.push("POSSIVEL_PRAZO_EM_DOBRO");
  if (d.conditionalOnEvent) why.push("PRAZO_CONDICIONADO_A_EVENTO");
  if (d.dayKind === "NAO_INFORMADO") why.push("UNIDADE_NAO_INFORMADA_PRESUMIDA_UTIL_ART_219");
  const hardStops = why.filter((w) => !["ALVO_DO_PRAZO_NAO_VERIFICADO", "UNIDADE_NAO_INFORMADA_PRESUMIDA_UTIL_ART_219"].includes(w));
  if (hardStops.length > 0) return finish("REQUIRES_REVIEW", "DURACAO_AMBIGUA", durations, { reviewReasons: why });
  return finish("EXPLICIT_DURATION", d.dayKind === "UTEIS" ? "DURACAO_EXPLICITA_DIAS_UTEIS" : "DURACAO_EXPLICITA_DIAS", durations, {
    reviewReasons: why,
    proposedCalculation: { quantity: d.quantity, unit: "DIAS_UTEIS", channel: "DIARIO_ELETRONICO" },
  });
}

/**
 * Candidato completo: núcleo textual + tipo de ato + destinatário por evidências + avisos do catálogo + expectativa.
 * Nada aqui produz vencimento: a janela potencial é calculada (se permitida) pelo serviço, só como aviso informativo.
 */
export function identifyDeadlineCandidate(input: PublicationInput): DeadlineCandidate {
  const core = identifyCore(input);
  const act = classifyAct(input.documentType);
  const restricted = input.confidentiality === "RESTRICTED";
  const norm = !restricted && input.text ? normalize(input.text) : "";
  const poles = (input.recipientPoles ?? []).map(poleFromDjenCode).filter((p): p is Pole => p !== null);
  const recipient = assessRecipient({
    identityMatched: input.monitoredAdvocateMatched === undefined ? null : input.monitoredAdvocateMatched,
    recipientPoles: poles,
    textAddressee: detectTextAddressee(norm),
    declaredPole: input.declaredPole ?? null,
  });

  let status = core.status;
  let ruleId = core.ruleId;
  const reviewReasons = [...core.reviewReasons];
  const notices: InformativeNotice[] = [];

  // Avisos recursais: só quando o texto NÃO traz prazo explícito aproveitável e o teor foi analisado (sem sigilo).
  const noExplicit = core.status === "NO_DEADLINE_IDENTIFIED" || core.status === "POTENTIAL";
  if (!restricted && noExplicit && core.textSha256 !== null) {
    for (const rule of automaticNoticesFor(act)) {
      notices.push(buildNotice(rule, act));
      reviewReasons.push(`ATO_RECORRIVEL:${act}`);
    }
    if (notices.length > 0 && status === "NO_DEADLINE_IDENTIFIED") {
      status = "POTENTIAL";
      ruleId = "ATO_RECORRIVEL_SEM_PRAZO_EXPRESSO";
    }
  }

  // Prazo condicionado: registra a expectativa; nunca presume data.
  const cond = core.durations.find((d) => !d.negativeContext && d.conditionalOnEvent);
  const expectation = cond && cond.conditionKind ? { conditionKind: cond.conditionKind, expectedMarco: detectExpectedMarco(norm.slice(Math.max(0, cond.position - 250), cond.position + 120)) } : null;

  if (input.recipientPoles !== undefined || input.monitoredAdvocateMatched !== undefined) {
    if (recipient.class !== "CONFIRMED") reviewReasons.push("DESTINATARIO_NAO_CONFIRMADO", `DESTINATARIO:${recipient.class}`);
  }
  return { ...core, status, ruleId, reviewReasons: [...new Set(reviewReasons)], act, recipient, notices, expectation };
}
