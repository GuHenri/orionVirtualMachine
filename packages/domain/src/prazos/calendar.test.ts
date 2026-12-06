import { describe, expect, it } from "vitest";
import { DomainError } from "../errors";
import { CalendarGapError, ForensicCalendar } from "./calendar";
import { addDays, dayOfWeek, diffDays, inArt220Window, isValidCivilDate, toCivilDate } from "./civil-date";
import { defaultTjdftCalendar, TJDFT_2026_PACK } from "./index";
import { calendarWith, testEvent, testYearPack } from "./prazos-fixtures";

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof DomainError ? e.code : e instanceof CalendarGapError ? e.code : "OTHER";
  }
  return "NO_ERROR";
};

describe("datas civis", () => {
  it("valida datas existentes e rejeita inexistentes e formatos inválidos", () => {
    expect(isValidCivilDate("2026-02-28")).toBe(true);
    expect(isValidCivilDate("2026-02-29")).toBe(false); // 2026 não é bissexto
    expect(isValidCivilDate("2028-02-29")).toBe(true);
    expect(isValidCivilDate("2026-13-01")).toBe(false);
    expect(isValidCivilDate("2026-1-1")).toBe(false);
    expect(isValidCivilDate("01/02/2026")).toBe(false);
    expect(isValidCivilDate(20260101)).toBe(false);
  });

  it("dias da semana conferidos manualmente (01/01/2026 = quinta; 01/01/2027 = sexta)", () => {
    expect(dayOfWeek("2026-01-01")).toBe(4);
    expect(dayOfWeek("2026-02-02")).toBe(1);
    expect(dayOfWeek("2026-04-21")).toBe(2);
    expect(dayOfWeek("2027-01-01")).toBe(5);
    expect(dayOfWeek("2027-01-21")).toBe(4);
  });

  it("aritmética por dia de calendário atravessa mês e ano sem depender de horário", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(diffDays("2026-01-01", "2027-01-01")).toBe(365);
  });

  it("converte instantes para a data civil de Brasília (fuso, não UTC)", () => {
    expect(toCivilDate("2026-02-02T01:30:00Z")).toBe("2026-02-01"); // 22:30 de 01/02 em Brasília
    expect(toCivilDate("2026-02-02T03:00:00Z")).toBe("2026-02-02"); // 00:00 em Brasília
    expect(toCivilDate("2026-02-02T02:59:59.999Z")).toBe("2026-02-01");
    expect(toCivilDate("2026-02-02")).toBe("2026-02-02");
    expect(code(() => toCivilDate("amanhã"))).toBe("INVALID_DATE");
    expect(code(() => toCivilDate("2026-02-30"))).toBe("INVALID_DATE");
    expect(code(() => toCivilDate("2026-02-02 10:00"))).toBe("INVALID_DATE");
  });

  it("janela do art. 220 inclui 20/12 e 20/01 e exclui 19/12 e 21/01", () => {
    expect(inArt220Window("2026-12-19")).toBe(false);
    expect(inArt220Window("2026-12-20")).toBe(true);
    expect(inArt220Window("2027-01-01")).toBe(true);
    expect(inArt220Window("2027-01-20")).toBe(true);
    expect(inArt220Window("2027-01-21")).toBe(false);
  });
});

describe("calendário forense TJDFT 2026", () => {
  const cal = defaultTjdftCalendar();

  it("cobre 2026 (oficial) e 2027 (provisório); outros anos são lacuna explícita", () => {
    expect(cal.coveredYears()).toEqual([2026, 2027]);
    expect([cal.isProvisional(2026), cal.isProvisional(2027)]).toEqual([false, true]);
    expect(code(() => cal.dayFacts("2025-12-31", "OPEN"))).toBe("CALENDAR_GAP");
    expect(code(() => cal.dayFacts("2028-01-21", "OPEN"))).toBe("CALENDAR_GAP");
    expect(cal.dayFacts("2027-01-21", "OPEN").provisional).toBe(true);
    expect(cal.dayFacts("2026-03-02", "OPEN").provisional).toBe(false);
  });

  it("2027 provisório: datas móveis da Páscoa (28/03/2027) e feriados do art. 60 da Lei 11.697/2008 sem expediente", () => {
    for (const d of ["2027-01-01", "2027-02-08", "2027-02-09", "2027-02-10", "2027-03-24", "2027-03-26", "2027-04-21", "2027-08-11", "2027-11-02", "2027-12-08", "2027-12-20", "2027-12-24", "2027-12-31"]) {
      expect([d, cal.dayFacts(d, "OPEN").noExpediente]).toEqual([d, true]);
    }
    expect(cal.dayFacts("2027-05-27", "OPEN").unverifiedEventIds).toEqual(["2027-corpus-christi"]);
    expect(cal.dayFacts("2027-03-23", "OPEN").noExpediente).toBe(false);
  });

  it("feriado legal, feriado forense, recesso e Semana Santa: sem expediente e não contados", () => {
    for (const d of ["2026-04-21", "2026-02-17", "2026-01-03", "2026-04-02", "2026-10-30", "2026-11-02", "2026-12-08", "2026-12-28"]) {
      const f = cal.dayFacts(d, "OPEN");
      expect(f.noExpediente, d).toBe(true);
      expect(f.notCountedAsBusinessDay, d).toBe(true);
    }
  });

  it("dias comuns úteis e fim de semana não úteis", () => {
    expect(cal.dayFacts("2026-02-02", "OPEN").noExpediente).toBe(false);
    expect(cal.dayFacts("2026-02-07", "OPEN").noExpediente).toBe(true); // sábado
    expect(cal.dayFacts("2026-02-08", "OPEN").noExpediente).toBe(true); // domingo
  });

  it("ponto facultativo e véspera sem rótulo têm efeito NÃO comprovado: dependem do cenário", () => {
    for (const d of ["2026-04-20", "2026-06-04", "2026-06-05", "2026-06-29", "2026-08-10", "2026-12-07", "2026-12-24", "2026-12-31"]) {
      const open = cal.dayFacts(d, "OPEN");
      const closed = cal.dayFacts(d, "CLOSED");
      expect(open.noExpediente, `${d} aberto`).toBe(false);
      expect(closed.noExpediente, `${d} fechado`).toBe(true);
      expect(open.unverifiedEventIds.length, d).toBeGreaterThan(0);
    }
  });

  it("todo evento tem fonte https, base legal, data de verificação e ids únicos", () => {
    const ids = new Set<string>();
    for (const e of cal.eventsInYear(2026)) {
      expect(e.sourceUrl).toMatch(/^https:\/\//);
      expect(e.legalBasis.length).toBeGreaterThan(5);
      expect(isValidCivilDate(e.verifiedAt)).toBe(true);
      expect(e.dateEnd >= e.dateStart).toBe(true);
      expect(ids.has(e.id)).toBe(false);
      ids.add(e.id);
    }
    expect(ids.size).toBeGreaterThanOrEqual(25);
  });

  it("a versão é estável para o mesmo conteúdo e muda quando o calendário muda", () => {
    expect(defaultTjdftCalendar().version).toBe(cal.version);
    const updated = cal.withYear({ ...TJDFT_2026_PACK, sourceVersion: "tjdft-2026@2026-03-01", events: [...TJDFT_2026_PACK.events, testEvent({ id: "extra", dateStart: "2026-03-10" })] });
    expect(updated.version).not.toBe(cal.version);
    expect(cal.dayFacts("2026-03-10", "OPEN").prazoSuspended).toBe(false); // o original não foi mutado
    expect(updated.dayFacts("2026-03-10", "OPEN").prazoSuspended).toBe(true);
  });

  it("describe() informa ano, versão das fontes, contagem de eventos e ressalvas", () => {
    const d = cal.describe();
    expect(d.years[0]).toMatchObject({ year: 2026, sourceVersion: "tjdft-2026@2025-12-29" });
    expect(d.years[0]!.unverifiedEventCount).toBe(8);
    expect(d.years[0]!.caveats.length).toBeGreaterThan(0);
  });
});

describe("validação do cadastro de eventos", () => {
  const make = (e: ReturnType<typeof testEvent>) => () => ForensicCalendar.create("TJDFT", [testYearPack(2026, [e])]);

  it("rejeita datas inválidas, intervalo invertido, id duplicado, tribunal e ano divergentes", () => {
    expect(code(make(testEvent({ id: "a", dateStart: "2026-02-30" })))).toBe("INVALID_DATE");
    expect(code(make(testEvent({ id: "a", dateStart: "2026-03-10", dateEnd: "2026-03-09" })))).toBe("INVALID_CALENDAR_EVENT");
    expect(code(make(testEvent({ id: "a", dateStart: "2026-03-10", tribunal: "TJSP" })))).toBe("INVALID_CALENDAR_EVENT");
    expect(code(make(testEvent({ id: "a", dateStart: "2027-03-10" })))).toBe("INVALID_CALENDAR_EVENT"); // fora do ano do pacote
    expect(code(make(testEvent({ id: "a", dateStart: "2026-03-10", legalBasis: " " })))).toBe("INVALID_CALENDAR_EVENT");
    expect(code(make(testEvent({ id: "a", dateStart: "2026-03-10", sourceUrl: "http://inseguro" })))).toBe("INVALID_CALENDAR_EVENT");
    expect(code(() => ForensicCalendar.create("TJDFT", [testYearPack(2026, [testEvent({ id: "a", dateStart: "2026-03-10" }), testEvent({ id: "a", dateStart: "2026-03-11" })])]))).toBe("INVALID_CALENDAR_EVENT");
    expect(code(() => ForensicCalendar.create("TJDFT", [testYearPack(2026), testYearPack(2026)]))).toBe("INVALID_CALENDAR");
  });

  it("suspensão extraordinária de prazo mantém o expediente (a publicação pode ocorrer) mas suspende o curso", () => {
    const c = calendarWith({ events2026: [testEvent({ id: "susp", dateStart: "2026-03-10", dateEnd: "2026-03-12" })] });
    const f = c.dayFacts("2026-03-11", "OPEN");
    expect(f.noExpediente).toBe(false);
    expect(f.prazoSuspended).toBe(true);
    expect(f.notCountedAsBusinessDay).toBe(true);
  });

  it("expediente reduzido não suspende a contagem, mas protrai o vencimento (sem expediente efetivo)", () => {
    const c = calendarWith({ events2026: [testEvent({ id: "red", dateStart: "2026-03-10", kind: "EXPEDIENTE_REDUZIDO", countingEffect: "NONE", expirationEffect: "SUSPENDS" })] });
    const f = c.dayFacts("2026-03-10", "OPEN");
    expect(f.notCountedAsBusinessDay).toBe(false);
    expect(f.noExpediente).toBe(false); // expediente reduzido ainda é dia útil para publicação (kind não remove expediente)
  });
});
