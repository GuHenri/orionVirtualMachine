import { createHash } from "node:crypto";
import { DomainError } from "../errors";
import { addDays, assertCivilDate, diffDays, inArt220Window, isWeekend, yearOf } from "./civil-date";

/**
 * Calendário forense: eventos auditáveis (norma, fonte, data de verificação) e regras de dia útil/contável.
 * Nada aqui é inferido: um dia só é "sem expediente" se um evento com efeito VERIFICADO (`SUSPENDS`) o declara.
 * Efeito `UNVERIFIED` significa "a fonte lista a data, mas não afirma o efeito sobre prazos": o motor trata o efeito
 * nos dois cenários e nunca confirma sozinho um resultado que dependa dessa dúvida.
 */
export const CALENDAR_EVENT_KINDS = [
  "FERIADO_LEGAL",
  "FERIADO_FORENSE",
  "RECESSO",
  "PONTO_FACULTATIVO",
  "SUSPENSAO_EXPEDIENTE",
  "SUSPENSAO_PRAZO",
  "EXPEDIENTE_REDUZIDO",
  "INDISPONIBILIDADE",
  "NAO_CLASSIFICADO",
] as const;
export type CalendarEventKind = (typeof CALENDAR_EVENT_KINDS)[number];

export type CalendarEventScope = "NACIONAL" | "DISTRITAL" | "FORENSE" | "TRIBUNAL";

/** SUSPENDS = efeito afirmado pela fonte; NONE = a fonte afirma que não há efeito; UNVERIFIED = efeito não comprovado. */
export type EventEffect = "SUSPENDS" | "NONE" | "UNVERIFIED";

export type ForensicCalendarEvent = {
  id: string;
  dateStart: string;
  dateEnd: string;
  tribunal: string;
  scope: CalendarEventScope;
  kind: CalendarEventKind;
  label: string;
  /** Efeito sobre a CONTAGEM (dia não é contado como dia útil / curso do prazo suspenso). */
  countingEffect: EventEffect;
  /** Efeito sobre o VENCIMENTO e a publicação (sem expediente: vencimento protraído; sem publicação no dia). */
  expirationEffect: EventEffect;
  /** Base legal EXATAMENTE como a fonte a imprime (não completar nem corrigir). */
  legalBasis: string;
  sourceUrl: string;
  verifiedAt: string;
  note?: string;
};

export type CalendarYearPack = {
  tribunal: string;
  year: number;
  /** Identifica a edição das fontes (ex.: `tjdft-2026@2025-12-29`). Muda quando o calendário é republicado. */
  sourceVersion: string;
  verifiedAt: string;
  sources: string[];
  events: ForensicCalendarEvent[];
  caveats?: string[];
  /** Pacote montado SEM a fonte oficial do ano (ex.: portaria ainda não publicada): todo cálculo que tocar o ano vira
   *  `REQUIRES_REVIEW` (data só para conferência, nunca sugestão validada). */
  provisional?: boolean;
};

export type Scenario = "OPEN" | "CLOSED";

export type DayFacts = {
  weekend: boolean;
  inArt220: boolean;
  /** Sem expediente forense (publicação não ocorre e vencimento é protraído). */
  noExpediente: boolean;
  /** Dia não conta como dia útil (feriado, recesso, suspensão de contagem). */
  notCountedAsBusinessDay: boolean;
  /** Curso do prazo suspenso por evento de suspensão de prazo (vale também para dias corridos). */
  prazoSuspended: boolean;
  eventIds: string[];
  /** Eventos com efeito `UNVERIFIED` que tocam o dia. */
  unverifiedEventIds: string[];
  /** O dia pertence a um ano com calendário PROVISÓRIO (sem fonte oficial). */
  provisional: boolean;
};

/** Lançada quando se consulta um dia de um ano sem calendário validado. */
export class CalendarGapError extends Error {
  readonly code = "CALENDAR_GAP";
  constructor(
    readonly date: string,
    readonly year: number,
  ) {
    super(`Sem calendário forense validado para ${year}`);
    this.name = "CalendarGapError";
  }
}

const REMOVES_EXPEDIENTE: ReadonlySet<CalendarEventKind> = new Set(["FERIADO_LEGAL", "FERIADO_FORENSE", "RECESSO", "PONTO_FACULTATIVO", "SUSPENSAO_EXPEDIENTE", "NAO_CLASSIFICADO"]);
const SUSPENDS_PRAZO: ReadonlySet<CalendarEventKind> = new Set(["SUSPENSAO_PRAZO", "INDISPONIBILIDADE"]);

function active(effect: EventEffect, scenario: Scenario): boolean {
  return effect === "SUSPENDS" || (effect === "UNVERIFIED" && scenario === "CLOSED");
}

function validateEvent(e: ForensicCalendarEvent, tribunal: string): void {
  if (!e.id || typeof e.id !== "string") throw new DomainError("INVALID_CALENDAR_EVENT", "evento sem id");
  assertCivilDate(e.dateStart, `${e.id}.dateStart`);
  assertCivilDate(e.dateEnd, `${e.id}.dateEnd`);
  assertCivilDate(e.verifiedAt, `${e.id}.verifiedAt`);
  if (e.dateEnd < e.dateStart) throw new DomainError("INVALID_CALENDAR_EVENT", `${e.id}: dateEnd anterior a dateStart`);
  if (e.tribunal !== tribunal) throw new DomainError("INVALID_CALENDAR_EVENT", `${e.id}: tribunal diverge do calendário`);
  if (!CALENDAR_EVENT_KINDS.includes(e.kind)) throw new DomainError("INVALID_CALENDAR_EVENT", `${e.id}: tipo desconhecido`);
  if (!e.legalBasis.trim() || !e.sourceUrl.trim()) throw new DomainError("INVALID_CALENDAR_EVENT", `${e.id}: fonte e base legal são obrigatórias`);
  if (!/^https:\/\//.test(e.sourceUrl)) throw new DomainError("INVALID_CALENDAR_EVENT", `${e.id}: sourceUrl deve ser https`);
  if (diffDays(e.dateStart, e.dateEnd) > 366) throw new DomainError("INVALID_CALENDAR_EVENT", `${e.id}: intervalo maior que um ano`);
}

export type CalendarDescription = {
  tribunal: string;
  version: string;
  years: { year: number; sourceVersion: string; verifiedAt: string; eventCount: number; unverifiedEventCount: number; caveats: string[]; provisional: boolean }[];
};

export class ForensicCalendar {
  private readonly byDate = new Map<string, ForensicCalendarEvent[]>();
  private readonly packs: Map<number, CalendarYearPack>;
  readonly version: string;

  private constructor(
    readonly tribunal: string,
    packs: CalendarYearPack[],
  ) {
    this.packs = new Map(packs.map((p) => [p.year, p]));
    const ids = new Set<string>();
    for (const pack of packs) {
      for (const e of pack.events) {
        if (ids.has(e.id)) throw new DomainError("INVALID_CALENDAR_EVENT", `id de evento duplicado: ${e.id}`);
        ids.add(e.id);
        for (let d = e.dateStart; d <= e.dateEnd; d = addDays(d, 1)) {
          if (yearOf(d) !== pack.year) throw new DomainError("INVALID_CALENDAR_EVENT", `${e.id}: data fora do ano ${pack.year} do pacote`);
          const list = this.byDate.get(d) ?? [];
          list.push(e);
          this.byDate.set(d, list);
        }
      }
    }
    this.version = ForensicCalendar.computeVersion(tribunal, packs);
  }

  /** Constrói e valida um calendário a partir de pacotes anuais. Pacotes de anos repetidos, datas ou eventos inválidos falham. */
  static create(tribunal: string, packs: CalendarYearPack[]): ForensicCalendar {
    if (!tribunal.trim()) throw new DomainError("INVALID_CALENDAR", "tribunal obrigatório");
    const years = new Set<number>();
    for (const p of packs) {
      if (p.tribunal !== tribunal) throw new DomainError("INVALID_CALENDAR", "pacote de outro tribunal");
      if (!Number.isInteger(p.year) || p.year < 2000 || p.year > 2200) throw new DomainError("INVALID_CALENDAR", "ano inválido");
      if (years.has(p.year)) throw new DomainError("INVALID_CALENDAR", `ano ${p.year} repetido`);
      years.add(p.year);
      assertCivilDate(p.verifiedAt, "verifiedAt");
      if (!p.sourceVersion.trim() || p.sources.length === 0) throw new DomainError("INVALID_CALENDAR", `${p.year}: versão e fontes obrigatórias`);
      for (const e of p.events) validateEvent(e, tribunal);
    }
    return new ForensicCalendar(tribunal, packs);
  }

  /** Devolve um NOVO calendário com o pacote do ano adicionado ou substituído (alterações normativas posteriores). */
  withYear(pack: CalendarYearPack): ForensicCalendar {
    const others = [...this.packs.values()].filter((p) => p.year !== pack.year);
    return ForensicCalendar.create(this.tribunal, [...others, pack]);
  }

  private static computeVersion(tribunal: string, packs: CalendarYearPack[]): string {
    const canon = [...packs]
      .sort((a, b) => a.year - b.year)
      .map((p) => ({
        y: p.year,
        v: p.sourceVersion,
        p: p.provisional === true,
        e: [...p.events]
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((e) => [e.id, e.dateStart, e.dateEnd, e.kind, e.countingEffect, e.expirationEffect, e.legalBasis, e.sourceUrl]),
      }));
    return `${tribunal.toLowerCase()}-${createHash("sha256").update(JSON.stringify(canon)).digest("hex").slice(0, 12)}`;
  }

  hasCoverage(year: number): boolean {
    return this.packs.has(year);
  }

  isProvisional(year: number): boolean {
    return this.packs.get(year)?.provisional === true;
  }

  coveredYears(): number[] {
    return [...this.packs.keys()].sort((a, b) => a - b);
  }

  describe(): CalendarDescription {
    return {
      tribunal: this.tribunal,
      version: this.version,
      years: [...this.packs.values()]
        .sort((a, b) => a.year - b.year)
        .map((p) => ({
          year: p.year,
          sourceVersion: p.sourceVersion,
          verifiedAt: p.verifiedAt,
          eventCount: p.events.length,
          unverifiedEventCount: p.events.filter((e) => e.countingEffect === "UNVERIFIED" || e.expirationEffect === "UNVERIFIED").length,
          caveats: p.caveats ?? [],
          provisional: p.provisional === true,
        })),
    };
  }

  eventsInYear(year: number): ForensicCalendarEvent[] {
    return [...(this.packs.get(year)?.events ?? [])].sort((a, b) => a.dateStart.localeCompare(b.dateStart) || a.id.localeCompare(b.id));
  }

  /** Fatos do dia sob um cenário para os efeitos `UNVERIFIED`. Lança `CalendarGapError` fora da cobertura validada. */
  dayFacts(date: string, scenario: Scenario): DayFacts {
    const year = yearOf(date);
    if (!this.packs.has(year)) throw new CalendarGapError(date, year);
    const events = this.byDate.get(date) ?? [];
    const weekend = isWeekend(date);
    let noExpediente = weekend;
    let notCounted = weekend;
    let prazoSuspended = false;
    const unverified: string[] = [];
    for (const e of events) {
      if (e.countingEffect === "UNVERIFIED" || e.expirationEffect === "UNVERIFIED") unverified.push(e.id);
      if (active(e.expirationEffect, scenario) && REMOVES_EXPEDIENTE.has(e.kind)) noExpediente = true;
      if (active(e.countingEffect, scenario)) {
        notCounted = true;
        if (SUSPENDS_PRAZO.has(e.kind)) prazoSuspended = true;
      }
    }
    if (noExpediente) notCounted = true;
    return { weekend, inArt220: inArt220Window(date), noExpediente, notCountedAsBusinessDay: notCounted, prazoSuspended, eventIds: events.map((e) => e.id), unverifiedEventIds: unverified, provisional: this.isProvisional(year) };
  }
}
