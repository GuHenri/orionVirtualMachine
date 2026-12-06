import { ForensicCalendar, type CalendarYearPack, type ForensicCalendarEvent } from "./calendar";
import { TJDFT_2026_PACK } from "./calendars/tjdft-2026";

/** Fixtures SÓ DE TESTE: calendários sintéticos para anos/eventos sem fonte oficial. Nunca usar fora de testes. */
export const TEST_SOURCE = "https://exemplo.invalid/fixture-de-teste";

export function testEvent(over: Partial<ForensicCalendarEvent> & Pick<ForensicCalendarEvent, "id" | "dateStart">): ForensicCalendarEvent {
  return {
    dateEnd: over.dateStart,
    tribunal: "TJDFT",
    scope: "TRIBUNAL",
    kind: "SUSPENSAO_PRAZO",
    label: "evento de teste",
    countingEffect: "SUSPENDS",
    expirationEffect: "NONE",
    legalBasis: "FIXTURE DE TESTE",
    sourceUrl: TEST_SOURCE,
    verifiedAt: "2026-11-17",
    ...over,
  };
}

export function testYearPack(year: number, events: ForensicCalendarEvent[] = []): CalendarYearPack {
  return { tribunal: "TJDFT", year, sourceVersion: `teste-${year}`, verifiedAt: "2026-11-17", sources: [TEST_SOURCE], events };
}

/** TJDFT 2026 real + extras sintéticos (anos adicionais e/ou eventos extraordinários). */
export function calendarWith(extra: { packs?: CalendarYearPack[]; events2026?: ForensicCalendarEvent[] } = {}): ForensicCalendar {
  const base = { ...TJDFT_2026_PACK, events: [...TJDFT_2026_PACK.events, ...(extra.events2026 ?? [])] };
  return ForensicCalendar.create("TJDFT", [base, ...(extra.packs ?? [])]);
}
