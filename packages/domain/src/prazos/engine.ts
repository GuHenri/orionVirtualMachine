import { DomainError } from "../errors";
import { CalendarGapError, type DayFacts, type ForensicCalendar, type Scenario } from "./calendar";
import { addDays, toCivilDate } from "./civil-date";

/**
 * Motor determinístico de prazos (sem IA, sem rede, sem banco). O resultado é sempre uma SUGESTÃO (`isFinal: false`):
 * só o advogado confirma. Casos fora do escopo validado retornam `UNSUPPORTED_RULE`/`REQUIRES_REVIEW`/`CALENDAR_GAP`
 * em vez de um vencimento com aparência definitiva.
 */
export const CALC_VERSION = "prazos-engine@1.0.0";

export type DeadlineUnit = "DIAS_UTEIS" | "DIAS_CORRIDOS";
export type CommunicationChannel = "DIARIO_ELETRONICO" | "DOMICILIO_JUDICIAL" | "INTIMACAO_PESSOAL" | "CITACAO" | "OUTRO";
export type DeadlineException = "FAZENDA_PUBLICA" | "DEFENSORIA_PUBLICA" | "MINISTERIO_PUBLICO" | "LITISCONSORTES" | "PRAZO_EM_HORAS" | "OUTRA";
export type ValidationStatus = "SUGGESTED" | "REQUIRES_REVIEW" | "UNSUPPORTED_RULE" | "CALENDAR_GAP";

export type CalculationInput = {
  tribunal: string;
  regime: "CIVEL" | "OUTRO";
  channel: CommunicationChannel;
  /** D0: data de disponibilização no Diário (data civil ou instante ISO; instantes são convertidos para Brasília). */
  availabilityDate: string;
  /** Data de publicação informada pela fonte, se houver. É conferida contra D1 derivado; nunca substitui o cálculo. */
  publicationDate?: string;
  /** Ciência efetiva, se conhecida. No Diário não altera o início do prazo (CPC art. 231, VII); só gera aviso. */
  acknowledgmentDate?: string;
  quantity: number;
  unit: DeadlineUnit;
  /** Obrigatória para `DIAS_CORRIDOS`: norma específica que determina a contagem corrida. */
  corridosLegalBasis?: string;
  exceptions?: DeadlineException[];
  /** Padrão `true` (CPC art. 220). */
  suspendedByArt220?: boolean;
};

export type LegalBasisRef = { norm: string; article: string; url: string; note: string };
export type ExcludedDay = { date: string; reasons: string[] };
export type CountedDay = { n: number; date: string };
export type Alternative = { scenario: "UNVERIFIED_DAYS_OPEN" | "UNVERIFIED_DAYS_CLOSED"; dueDate: string; deadlineStartDate: string };

export type CalculationResult = {
  /** Sempre `false`: o módulo nunca produz prazo fatal definitivo. */
  isFinal: false;
  validationStatus: ValidationStatus;
  calcVersion: string;
  calendarVersion: string;
  availabilityDate: string | null;
  publicationDate: string | null;
  deadlineStartDate: string | null;
  quantity: number;
  unit: DeadlineUnit;
  countedDays: CountedDay[];
  excludedDays: ExcludedDay[];
  suggestedDueDate: string | null;
  /** Preenchido se o vencimento nominal caiu em dia sem expediente e foi protraído (CPC art. 224 §1º). */
  protractedFrom: string | null;
  alternatives: Alternative[];
  unverifiedEventIds: string[];
  reasons: string[];
  warnings: string[];
  legalBasis: LegalBasisRef[];
  gap: { date: string; year: number } | null;
};

const CPC = "https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2015/lei/l13105.htm";
const L11419 = "https://www.planalto.gov.br/ccivil_03/_ato2004-2006/2006/lei/l11419.htm";
const PORTARIA = "https://sei.tjdft.jus.br/sei/publicacoes/controlador_publicacoes.php?acao=publicacao_visualizar&id_orgao_publicacao=0&id_documento=5146952";

const BASIS = {
  d1: { norm: "CPC (Lei 13.105/2015); Lei 11.419/2006", article: "CPC art. 224 §2º; Lei 11.419 art. 4º §3º", url: CPC, note: "Publicação = primeiro dia útil seguinte ao da disponibilização." },
  d2: { norm: "CPC (Lei 13.105/2015); Lei 11.419/2006", article: "CPC art. 224 §3º; Lei 11.419 art. 4º §4º; CPC art. 231, VII", url: CPC, note: "A contagem começa no primeiro dia útil seguinte ao da publicação." },
  caput: { norm: "CPC (Lei 13.105/2015)", article: "art. 224, caput", url: CPC, note: "Exclui o dia do começo e inclui o dia do vencimento." },
  uteis: { norm: "CPC (Lei 13.105/2015)", article: "art. 219", url: CPC, note: "Na contagem de prazo em dias, computam-se somente os dias úteis (apenas prazos processuais)." },
  art220: { norm: "CPC (Lei 13.105/2015)", article: "art. 220", url: CPC, note: "Suspende-se o curso do prazo de 20 de dezembro a 20 de janeiro, inclusive." },
  protraction: { norm: "CPC (Lei 13.105/2015)", article: "art. 224 §1º", url: CPC, note: "Vencimento em dia sem expediente é protraído para o primeiro dia útil seguinte." },
  feriado: { norm: "Portaria Conjunta TJDFT 105/2025", article: "arts. 4º e 5º", url: PORTARIA, note: "Feriado suspende o expediente; prazos que se iniciem ou completem em feriado prorrogam-se ao primeiro dia útil." },
} satisfies Record<string, LegalBasisRef>;

const MAX_SCAN_DAYS = 3_000;

type ScenarioRun = {
  d1: string;
  d2: string;
  counted: CountedDay[];
  excluded: ExcludedDay[];
  nominalDue: string;
  due: string;
  touchedArt220: boolean;
  touchedEvents: Set<string>;
  unverifiedSeen: Set<string>;
  /** Anos com calendário provisório consultados no cálculo. */
  provisionalYears: Set<number>;
  disponibilizacaoSemExpediente: boolean;
};

function reasonsOf(f: DayFacts, suspendedByArt220: boolean): string[] {
  const r: string[] = [];
  if (f.weekend) r.push("FIM_DE_SEMANA");
  if (suspendedByArt220 && f.inArt220) r.push("SUSPENSAO_ART_220_CPC");
  for (const id of f.eventIds) r.push(`EVENTO:${id}`);
  return r;
}

function runScenario(calendar: ForensicCalendar, input: Required<Pick<CalculationInput, "quantity" | "unit">> & { d0: string; suspendedByArt220: boolean }, scenario: Scenario): ScenarioRun {
  const { d0, quantity, unit, suspendedByArt220 } = input;
  const touchedEvents = new Set<string>();
  const unverifiedSeen = new Set<string>();
  const provisionalYears = new Set<number>();
  const facts = (date: string): DayFacts => {
    const f = calendar.dayFacts(date, scenario);
    for (const id of f.eventIds) touchedEvents.add(id);
    for (const id of f.unverifiedEventIds) unverifiedSeen.add(id);
    if (f.provisional) provisionalYears.add(Number(date.slice(0, 4)));
    return f;
  };
  const paused = (f: DayFacts) => f.prazoSuspended || (suspendedByArt220 && f.inArt220);

  const d0Facts = facts(d0);

  // D1: primeiro dia com expediente após a disponibilização (a suspensão do art. 220 não impede a publicação).
  let d1 = addDays(d0, 1);
  for (let i = 0; facts(d1).noExpediente; i += 1) {
    if (i > MAX_SCAN_DAYS) throw new DomainError("SCAN_LIMIT", "limite de varredura excedido ao localizar a publicação");
    d1 = addDays(d1, 1);
  }

  // D2: primeiro dia com expediente e prazo em curso após D1 (= dia 1 da contagem).
  let touchedArt220 = false;
  let d2 = addDays(d1, 1);
  for (let i = 0; ; i += 1) {
    if (i > MAX_SCAN_DAYS) throw new DomainError("SCAN_LIMIT", "limite de varredura excedido ao localizar o início do prazo");
    const f = facts(d2);
    if (!f.noExpediente && !paused(f)) break;
    if (suspendedByArt220 && f.inArt220) touchedArt220 = true;
    d2 = addDays(d2, 1);
  }

  const counted: CountedDay[] = [];
  const excluded: ExcludedDay[] = [];
  let cursor = d2;
  for (let i = 0; counted.length < quantity; i += 1) {
    if (i > MAX_SCAN_DAYS) throw new DomainError("SCAN_LIMIT", "limite de varredura excedido na contagem");
    const f = facts(cursor);
    const isPaused = paused(f);
    const counts = unit === "DIAS_UTEIS" ? !f.notCountedAsBusinessDay && !isPaused : !isPaused;
    if (counts) counted.push({ n: counted.length + 1, date: cursor });
    else {
      excluded.push({ date: cursor, reasons: reasonsOf(f, suspendedByArt220) });
      if (suspendedByArt220 && f.inArt220) touchedArt220 = true;
    }
    if (counted.length < quantity) cursor = addDays(cursor, 1);
  }
  const nominalDue = counted[counted.length - 1]!.date;

  // Protração do vencimento (art. 224 §1º): dia sem expediente ou com prazo suspenso.
  let due = nominalDue;
  for (let i = 0; ; i += 1) {
    if (i > MAX_SCAN_DAYS) throw new DomainError("SCAN_LIMIT", "limite de varredura excedido na protração");
    const f = facts(due);
    if (!f.noExpediente && !paused(f)) break;
    due = addDays(due, 1);
  }
  return { d1, d2, counted, excluded, nominalDue, due, touchedArt220, touchedEvents, unverifiedSeen, provisionalYears, disponibilizacaoSemExpediente: d0Facts.noExpediente };
}

function empty(base: Pick<CalculationResult, "calendarVersion" | "quantity" | "unit">): CalculationResult {
  return {
    isFinal: false,
    validationStatus: "UNSUPPORTED_RULE",
    calcVersion: CALC_VERSION,
    availabilityDate: null,
    publicationDate: null,
    deadlineStartDate: null,
    countedDays: [],
    excludedDays: [],
    suggestedDueDate: null,
    protractedFrom: null,
    alternatives: [],
    unverifiedEventIds: [],
    reasons: [],
    warnings: [],
    legalBasis: [],
    gap: null,
    ...base,
  };
}

/** Calcula uma SUGESTÃO de vencimento. Entradas estruturalmente inválidas lançam `DomainError`; regras fora do escopo retornam status. */
export function calculateDeadline(input: CalculationInput, calendar: ForensicCalendar): CalculationResult {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 365) {
    throw new DomainError("INVALID_INPUT", "quantidade de dias deve ser inteiro entre 1 e 365");
  }
  if (input.unit !== "DIAS_UTEIS" && input.unit !== "DIAS_CORRIDOS") throw new DomainError("INVALID_INPUT", "unidade do prazo inválida");
  const d0 = toCivilDate(input.availabilityDate);
  const out = empty({ calendarVersion: calendar.version, quantity: input.quantity, unit: input.unit });
  out.availabilityDate = d0;

  // Escopo validado: cível, mesmo tribunal do calendário, comunicação por Diário Eletrônico, sem exceções.
  if (input.tribunal !== calendar.tribunal) out.reasons.push("TRIBUNAL_NAO_SUPORTADO");
  if (input.regime !== "CIVEL") out.reasons.push("REGIME_NAO_SUPORTADO");
  if (input.channel !== "DIARIO_ELETRONICO") out.reasons.push(`CANAL_NAO_SUPORTADO:${input.channel}`);
  for (const ex of input.exceptions ?? []) out.reasons.push(`EXCECAO_NAO_SUPORTADA:${ex}`);
  if (input.unit === "DIAS_CORRIDOS" && !input.corridosLegalBasis?.trim()) out.reasons.push("DIAS_CORRIDOS_SEM_FUNDAMENTO");
  if (out.reasons.length > 0) {
    out.validationStatus = "UNSUPPORTED_RULE";
    out.warnings.push("Regra fora do escopo validado desta versão: nenhum vencimento foi calculado.");
    return out;
  }

  const suspendedByArt220 = input.suspendedByArt220 ?? true;
  const base = { d0, quantity: input.quantity, unit: input.unit, suspendedByArt220 };
  let open: ScenarioRun;
  let closed: ScenarioRun;
  try {
    open = runScenario(calendar, base, "OPEN");
    closed = runScenario(calendar, base, "CLOSED");
  } catch (err) {
    if (err instanceof CalendarGapError) {
      out.validationStatus = "CALENDAR_GAP";
      out.gap = { date: err.date, year: err.year };
      out.reasons.push(`CALENDARIO_SEM_COBERTURA:${err.year}`);
      out.warnings.push(`Sem calendário forense validado para ${err.year}: o vencimento não pode ser calculado nem confirmado.`);
      return out;
    }
    throw err;
  }

  const same = open.d1 === closed.d1 && open.d2 === closed.d2 && open.due === closed.due;
  const primary = open.due <= closed.due ? open : closed; // a data mais cedo é a mais segura para o advogado
  const unverified = [...new Set([...open.unverifiedSeen, ...closed.unverifiedSeen])].sort();

  out.publicationDate = primary.d1;
  out.deadlineStartDate = primary.d2;
  out.countedDays = primary.counted;
  out.excludedDays = primary.excluded;
  out.suggestedDueDate = primary.due;
  out.protractedFrom = primary.due !== primary.nominalDue ? primary.nominalDue : null;
  out.unverifiedEventIds = unverified;
  out.legalBasis = [BASIS.d1, BASIS.d2, BASIS.caput];
  if (input.unit === "DIAS_UTEIS") out.legalBasis.push(BASIS.uteis);
  if (suspendedByArt220 && (primary.touchedArt220 || closed.touchedArt220)) out.legalBasis.push(BASIS.art220);
  if (out.protractedFrom) out.legalBasis.push(BASIS.protraction);
  if (out.excludedDays.some((d) => d.reasons.some((r) => r.startsWith("EVENTO:")))) out.legalBasis.push(BASIS.feriado);

  let status: ValidationStatus = "SUGGESTED";
  if (!same) {
    status = "REQUIRES_REVIEW";
    out.reasons.push("EFEITO_DE_DATA_NAO_COMPROVADO_ALTERA_O_RESULTADO");
    out.alternatives = [
      { scenario: "UNVERIFIED_DAYS_OPEN", dueDate: open.due, deadlineStartDate: open.d2 },
      { scenario: "UNVERIFIED_DAYS_CLOSED", dueDate: closed.due, deadlineStartDate: closed.d2 },
    ];
    out.warnings.push("A fonte lista datas sem afirmar seu efeito sobre prazos e o vencimento muda conforme esse efeito; foi sugerida a data mais cedo.");
  } else if (unverified.length > 0) {
    out.warnings.push("Datas com efeito não comprovado foram consideradas no intervalo, mas não alteram o vencimento sugerido.");
  }
  if (input.unit === "DIAS_CORRIDOS") {
    status = "REQUIRES_REVIEW";
    out.reasons.push("DIAS_CORRIDOS_NORMA_ESPECIFICA");
    out.warnings.push(`Contagem em dias corridos fundamentada em: ${input.corridosLegalBasis!.trim()}. Fora do escopo inicial: revisar.`);
  }
  if (input.publicationDate !== undefined) {
    const informed = toCivilDate(input.publicationDate);
    if (informed !== primary.d1) {
      status = "REQUIRES_REVIEW";
      out.reasons.push("PUBLICACAO_INFORMADA_DIVERGE_DO_CALCULO");
      out.warnings.push(`Publicação informada (${informed}) difere do primeiro dia útil após a disponibilização (${primary.d1}).`);
    }
  }
  // Calendário PROVISÓRIO (ano sem a fonte oficial): a data é mostrada para conferência, mas nunca como sugestão validada.
  const provisional = [...new Set([...open.provisionalYears, ...closed.provisionalYears])].sort((a, b) => a - b);
  if (provisional.length > 0) {
    status = "REQUIRES_REVIEW";
    for (const y of provisional) out.reasons.push(`CALENDARIO_PROVISORIO:${y}`);
    out.warnings.push(`Calendário forense provisório para ${provisional.join(", ")} (portaria oficial ainda não publicada): confira os dias sem expediente antes de adotar o vencimento.`);
  }
  if (input.acknowledgmentDate !== undefined) {
    out.warnings.push("Ciência informada não altera o início do prazo na comunicação por Diário (CPC art. 231, VII); não foi utilizada.");
  }
  if (open.disponibilizacaoSemExpediente) out.warnings.push("A data de disponibilização informada não é dia de expediente.");
  out.validationStatus = status;
  return out;
}
