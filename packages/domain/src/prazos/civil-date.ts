import { DomainError } from "../errors";

/**
 * Datas civis (`AAAA-MM-DD`), sem hora e sem fuso. Prazos processuais contam DIAS DO CALENDÁRIO do tribunal, nunca
 * múltiplos de 24 h: toda aritmética aqui é feita sobre o número do dia (UTC só como contador, sem horário de verão).
 */
const CIVIL = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;
export const FORENSIC_TIME_ZONE = "America/Sao_Paulo";

export function isValidCivilDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = CIVIL.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1900 || y > 2200) return false;
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

export function assertCivilDate(value: unknown, field = "data"): string {
  if (!isValidCivilDate(value)) throw new DomainError("INVALID_DATE", `${field} inválida: esperado AAAA-MM-DD existente no calendário`);
  return value;
}

export function toEpochDay(date: string): number {
  assertCivilDate(date);
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Math.round(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

export function fromEpochDay(day: number): string {
  const t = new Date(day * MS_PER_DAY);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(t.getUTCFullYear(), 4)}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`;
}

export function addDays(date: string, days: number): string {
  return fromEpochDay(toEpochDay(date) + days);
}

/** Diferença `b - a` em dias de calendário. */
export function diffDays(a: string, b: string): number {
  return toEpochDay(b) - toEpochDay(a);
}

/** 0 = domingo … 6 = sábado. */
export function dayOfWeek(date: string): number {
  return new Date(toEpochDay(date) * MS_PER_DAY).getUTCDay();
}

export function isWeekend(date: string): boolean {
  const w = dayOfWeek(date);
  return w === 0 || w === 6;
}

export function yearOf(date: string): number {
  return Number(assertCivilDate(date).slice(0, 4));
}

/** Período de suspensão do art. 220 do CPC: de 20 de dezembro a 20 de janeiro, inclusive. */
export function inArt220Window(date: string): boolean {
  const mmdd = assertCivilDate(date).slice(5);
  return mmdd >= "12-20" || mmdd <= "01-20";
}

/**
 * Converte um instante (ISO com hora e fuso, ou `Date`) na data civil de Brasília. Uma data sem hora passa como está.
 * Evita que `2026-02-02T01:30:00Z` (ainda 01/02 em Brasília) seja tratado como dia 02.
 */
export function toCivilDate(input: string | Date): string {
  if (typeof input === "string" && CIVIL.test(input)) return assertCivilDate(input);
  const instant = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(instant.getTime()) || (typeof input === "string" && !/^\d{4}-\d{2}-\d{2}T/.test(input))) {
    throw new DomainError("INVALID_DATE", "instante inválido: esperado AAAA-MM-DD ou ISO 8601 com hora");
  }
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: FORENSIC_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
  return assertCivilDate(parts);
}
