import { describe, expect, it } from "vitest";
import { DomainError } from "../errors";
import { calculateDeadline, CALC_VERSION, type CalculationInput } from "./engine";
import { defaultTjdftCalendar } from "./index";
import { calendarWith, testEvent, testYearPack } from "./prazos-fixtures";

/**
 * Os valores esperados vêm de Docs/domain/prazos-exemplos-conferidos.md (derivados à mão da tabela oficial do TJDFT,
 * da Portaria Conjunta 105/2025 e dos arts. 219, 220 e 224 do CPC), NÃO do próprio motor.
 */
const cal = defaultTjdftCalendar();
const input = (availabilityDate: string, quantity: number, over: Partial<CalculationInput> = {}): CalculationInput => ({
  tribunal: "TJDFT",
  regime: "CIVEL",
  channel: "DIARIO_ELETRONICO",
  availabilityDate,
  quantity,
  unit: "DIAS_UTEIS",
  ...over,
});
const year2027 = testYearPack(2027); // sintético: sem eventos

describe("prazos em dias úteis (exemplos conferidos)", () => {
  it("#1 publicação numa segunda-feira: 5 dias úteis", () => {
    const r = calculateDeadline(input("2026-02-02", 5), cal);
    expect(r).toMatchObject({ validationStatus: "SUGGESTED", publicationDate: "2026-02-03", deadlineStartDate: "2026-02-04", suggestedDueDate: "2026-02-10", isFinal: false });
    expect(r.countedDays.map((d) => d.date)).toEqual(["2026-02-04", "2026-02-05", "2026-02-06", "2026-02-09", "2026-02-10"]);
    expect(r.protractedFrom).toBeNull();
  });

  it("#2 publicação numa sexta-feira com feriado forense (Carnaval) na contagem: 5 dias úteis", () => {
    const r = calculateDeadline(input("2026-02-06", 5), cal);
    expect(r).toMatchObject({ validationStatus: "SUGGESTED", publicationDate: "2026-02-09", deadlineStartDate: "2026-02-10", suggestedDueDate: "2026-02-19" });
    expect(r.excludedDays.map((d) => d.date)).toEqual(["2026-02-14", "2026-02-15", "2026-02-16", "2026-02-17", "2026-02-18"]);
    expect(r.excludedDays.find((d) => d.date === "2026-02-17")!.reasons).toContain("EVENTO:2026-carnaval");
  });

  it("#3 15 dias úteis atravessando o Carnaval", () => {
    const r = calculateDeadline(input("2026-02-02", 15), cal);
    expect(r).toMatchObject({ validationStatus: "SUGGESTED", suggestedDueDate: "2026-02-27", deadlineStartDate: "2026-02-04" });
    expect(r.countedDays).toHaveLength(15);
    expect(r.legalBasis.map((b) => b.norm).join(" ")).toContain("Portaria Conjunta TJDFT 105/2025"); // fundamento do feriado registrado
  });

  it("D1 e D2 saltam fim de semana: disponibilização na sexta publica na segunda e conta a partir de terça", () => {
    const r = calculateDeadline(input("2026-03-06", 1), cal); // sexta
    expect(r).toMatchObject({ publicationDate: "2026-03-09", deadlineStartDate: "2026-03-10", suggestedDueDate: "2026-03-10" });
  });

  it("#5 suspensão extraordinária por portaria (evento de teste) interrompe a contagem", () => {
    const c = calendarWith({ events2026: [testEvent({ id: "susp-teste", dateStart: "2026-03-10", dateEnd: "2026-03-12" })] });
    const r = calculateDeadline(input("2026-03-02", 5), c);
    expect(r).toMatchObject({ validationStatus: "SUGGESTED", deadlineStartDate: "2026-03-04", suggestedDueDate: "2026-03-13" });
    expect(r.countedDays.map((d) => d.date)).toEqual(["2026-03-04", "2026-03-05", "2026-03-06", "2026-03-09", "2026-03-13"]);
  });

  it("#6 início dentro de 20/12–20/01: a contagem começa no primeiro dia contável após 20/01", () => {
    const r = calculateDeadline(input("2026-01-13", 5), cal);
    expect(r).toMatchObject({ validationStatus: "SUGGESTED", publicationDate: "2026-01-14", deadlineStartDate: "2026-01-21", suggestedDueDate: "2026-01-27" });
    expect(r.legalBasis.map((b) => b.article)).toContain("art. 220");
  });

  it("#7 prazo de 15 dias úteis que atravessa a mudança de ano e a suspensão do art. 220", () => {
    const c = calendarWith({ packs: [year2027] });
    const r = calculateDeadline(input("2026-12-09", 15), c);
    expect(r).toMatchObject({ validationStatus: "SUGGESTED", publicationDate: "2026-12-10", deadlineStartDate: "2026-12-11", suggestedDueDate: "2027-02-02" });
    const dates = r.countedDays.map((d) => d.date);
    expect(dates.slice(0, 6)).toEqual(["2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]);
    expect(dates[6]).toBe("2027-01-21"); // nada contado de 20/12 a 20/01
    expect(r.excludedDays.some((d) => d.reasons.includes("SUSPENSAO_ART_220_CPC"))).toBe(true);
  });

  it("#7b o mesmo prazo de 5 dias úteis termina antes da suspensão (não é afetado)", () => {
    const c = calendarWith({ packs: [year2027] });
    const r = calculateDeadline(input("2026-12-09", 5), c);
    expect(r).toMatchObject({ validationStatus: "SUGGESTED", suggestedDueDate: "2026-12-17" });
  });

  it("art. 220 desligado por regra: a contagem não é suspensa (parâmetro explícito)", () => {
    const r = calculateDeadline(input("2026-01-13", 2, { suspendedByArt220: false }), cal);
    expect(r).toMatchObject({ deadlineStartDate: "2026-01-15", suggestedDueDate: "2026-01-16" });
  });
});

describe("dias corridos (apenas com norma específica) e protração", () => {
  const basis = "NORMA ESPECÍFICA DE TESTE";

  it("#4 vencimento nominal em feriado é protraído ao primeiro dia útil (art. 224 §1º)", () => {
    const r = calculateDeadline(input("2026-04-13", 7, { unit: "DIAS_CORRIDOS", corridosLegalBasis: basis }), cal);
    expect(r).toMatchObject({ validationStatus: "REQUIRES_REVIEW", deadlineStartDate: "2026-04-15", suggestedDueDate: "2026-04-22", protractedFrom: "2026-04-21" });
    expect(r.reasons).toContain("DIAS_CORRIDOS_NORMA_ESPECIFICA");
    expect(r.legalBasis.map((b) => b.article)).toContain("art. 224 §1º");
  });

  it("#8 dias corridos que terminam no domingo vencem na segunda-feira", () => {
    const r = calculateDeadline(input("2026-03-02", 12, { unit: "DIAS_CORRIDOS", corridosLegalBasis: basis }), cal);
    expect(r).toMatchObject({ suggestedDueDate: "2026-03-16", protractedFrom: "2026-03-15" });
  });

  it("#9 dias corridos que terminam em dia útil não são protraídos", () => {
    const r = calculateDeadline(input("2026-03-02", 10, { unit: "DIAS_CORRIDOS", corridosLegalBasis: basis }), cal);
    expect(r).toMatchObject({ suggestedDueDate: "2026-03-13", protractedFrom: null });
    expect(r.countedDays).toHaveLength(10);
  });

  it("dias corridos sem fundamento normativo não são calculados", () => {
    const r = calculateDeadline(input("2026-03-02", 10, { unit: "DIAS_CORRIDOS" }), cal);
    expect(r).toMatchObject({ validationStatus: "UNSUPPORTED_RULE", suggestedDueDate: null });
    expect(r.reasons).toContain("DIAS_CORRIDOS_SEM_FUNDAMENTO");
  });

  it("dias corridos também respeitam a suspensão de prazo por portaria", () => {
    const c = calendarWith({ events2026: [testEvent({ id: "susp-teste", dateStart: "2026-03-06", dateEnd: "2026-03-08" })] });
    const r = calculateDeadline(input("2026-03-02", 5, { unit: "DIAS_CORRIDOS", corridosLegalBasis: basis }), c);
    // D2=04/03; contados 04,05 | 06–08 suspensos | 09,10,11 → vence 11/03
    expect(r.suggestedDueDate).toBe("2026-03-11");
  });
});

describe("efeito não comprovado (pontos facultativos) e lacunas de calendário", () => {
  it("#10 divergência entre os cenários: REQUIRES_REVIEW com as duas datas e a mais cedo sugerida", () => {
    const r = calculateDeadline(input("2026-04-16", 3), cal);
    expect(r.validationStatus).toBe("REQUIRES_REVIEW");
    expect(r.suggestedDueDate).toBe("2026-04-23");
    expect(r.alternatives).toEqual([
      { scenario: "UNVERIFIED_DAYS_OPEN", dueDate: "2026-04-23", deadlineStartDate: "2026-04-20" },
      { scenario: "UNVERIFIED_DAYS_CLOSED", dueDate: "2026-04-24", deadlineStartDate: "2026-04-22" },
    ]);
    expect(r.unverifiedEventIds).toContain("2026-ponto-0420");
    expect(r.reasons).toContain("EFEITO_DE_DATA_NAO_COMPROVADO_ALTERA_O_RESULTADO");
  });

  it("intervalo que não toca data não comprovada não gera aviso", () => {
    const r = calculateDeadline(input("2026-04-06", 8), cal); // D2=08/04; 8,9,10,13,14,15,16,17 → vence 17/04, antes de 20/04
    expect(r).toMatchObject({ validationStatus: "SUGGESTED", suggestedDueDate: "2026-04-17" });
    expect(r.unverifiedEventIds).toEqual([]);
  });

  it("data não comprovada tocada sem alterar o vencimento (dias corridos) gera aviso e lista o evento", () => {
    const r = calculateDeadline(input("2026-04-13", 7, { unit: "DIAS_CORRIDOS", corridosLegalBasis: "NORMA DE TESTE" }), cal);
    expect(r.suggestedDueDate).toBe("2026-04-22");
    expect(r.alternatives).toEqual([]);
    expect(r.unverifiedEventIds).toEqual(["2026-ponto-0420"]);
    expect(r.warnings.join(" ")).toContain("não alteram o vencimento");
  });

  it("#14 prazo que depende de ano sem calendário (2028): CALENDAR_GAP, sem vencimento", () => {
    const r = calculateDeadline(input("2027-12-14", 5), cal);
    expect(r).toMatchObject({ validationStatus: "CALENDAR_GAP", suggestedDueDate: null, isFinal: false });
    expect(r.gap).toEqual({ date: "2028-01-01", year: 2028 });
    expect(r.reasons).toContain("CALENDARIO_SEM_COBERTURA:2028");
  });

  it("ano PROVISÓRIO (2027, sem portaria): mostra a data para conferência, mas NUNCA como SUGGESTED", () => {
    const r = calculateDeadline(input("2026-12-14", 5), cal); // cruza o recesso e cai em 2027
    expect(r.validationStatus).toBe("REQUIRES_REVIEW");
    expect(r.suggestedDueDate).toMatch(/^2027-/);
    expect(r.gap).toBeNull();
    expect(r.reasons).toContain("CALENDARIO_PROVISORIO:2027");
    expect(r.warnings.join(" ")).toMatch(/provisório/);
    // inteiramente dentro de 2027 também
    expect(calculateDeadline(input("2027-03-01", 5), cal).validationStatus).toBe("REQUIRES_REVIEW");
  });

  it("ano provisório só afeta quem o toca: cálculo inteiro em 2026 continua SUGGESTED", () => {
    expect(calculateDeadline(input("2026-02-02", 5), cal)).toMatchObject({ validationStatus: "SUGGESTED", suggestedDueDate: "2026-02-10" });
  });

  it("#12 disponibilização em ano sem calendário: CALENDAR_GAP", () => {
    expect(calculateDeadline(input("2025-06-10", 5), cal)).toMatchObject({ validationStatus: "CALENDAR_GAP", suggestedDueDate: null });
  });

  it("#15 calendário posteriormente atualizado muda a versão e pode mudar o vencimento", () => {
    const before = calculateDeadline(input("2026-03-02", 5), cal);
    const updated = cal.withYear({
      tribunal: "TJDFT",
      year: 2026,
      sourceVersion: "tjdft-2026@2026-03-01",
      verifiedAt: "2026-11-17",
      sources: ["https://exemplo.invalid/x"],
      events: [...cal.eventsInYear(2026), testEvent({ id: "nova-portaria", dateStart: "2026-03-05" })],
    });
    const after = calculateDeadline(input("2026-03-02", 5), updated);
    expect(before.suggestedDueDate).toBe("2026-03-10");
    expect(after.suggestedDueDate).toBe("2026-03-11");
    expect(after.calendarVersion).not.toBe(before.calendarVersion);
  });
});

describe("varredura: a dúvida do calendário nunca vira vencimento aparentemente validado", () => {
  it("para toda disponibilização de 2026 e prazos de 1 a 20 dias úteis: se as datas UNVERIFIED mudam o resultado, o status NÃO é SUGGESTED", () => {
    let divergent = 0;
    let touched = 0;
    for (let doy = 0; doy < 365; doy += 1) {
      const d = new Date(Date.UTC(2026, 0, 1 + doy)).toISOString().slice(0, 10);
      for (let q = 1; q <= 20; q += 1) {
        const r = calculateDeadline(input(d, q), cal);
        expect(r.isFinal).toBe(false);
        if (r.validationStatus === "CALENDAR_GAP") {
          expect(r.suggestedDueDate).toBeNull();
          continue;
        }
        if (r.unverifiedEventIds.length > 0) touched += 1;
        if (r.alternatives.length > 0) {
          divergent += 1;
          expect(r.validationStatus).toBe("REQUIRES_REVIEW");
          // Os cenários divergem em D1, D2 ou vencimento. Perto do recesso, as vésperas UNVERIFIED de 24/12 e 31/12 podem mudar
          // SÓ a publicação (D1): o art. 220 suspende até 20/01 e D2/vencimento coincidem. Mesmo assim o status fica
          // REQUIRES_REVIEW (lado seguro), checado acima; aqui só se garante que a sugestão nunca é a data mais tardia.
          const [a, b] = r.alternatives;
          expect(r.suggestedDueDate! <= a!.dueDate && r.suggestedDueDate! <= b!.dueDate).toBe(true);
          expect(r.suggestedDueDate).toBe([r.alternatives[0]!.dueDate, r.alternatives[1]!.dueDate].sort()[0]); // sugere a mais cedo
        } else if (r.unverifiedEventIds.length === 0) {
          expect(["SUGGESTED", "REQUIRES_REVIEW"]).toContain(r.validationStatus);
        }
      }
    }
    expect(touched).toBeGreaterThan(100); // a varredura realmente cruza as datas não comprovadas
    expect(divergent).toBeGreaterThan(20);
  }, 60_000); // varre 365 dias x 20 prazos: sob carga passa de 5 s (timeout explícito, não flakiness)
});

describe("regras fora do escopo e entradas inválidas", () => {
  it.each([
    ["intimação pessoal", { channel: "INTIMACAO_PESSOAL" as const }, "CANAL_NAO_SUPORTADO:INTIMACAO_PESSOAL"],
    ["Domicílio Judicial Eletrônico", { channel: "DOMICILIO_JUDICIAL" as const }, "CANAL_NAO_SUPORTADO:DOMICILIO_JUDICIAL"],
    ["citação", { channel: "CITACAO" as const }, "CANAL_NAO_SUPORTADO:CITACAO"],
    ["prazo em dobro da Fazenda", { exceptions: ["FAZENDA_PUBLICA" as const] }, "EXCECAO_NAO_SUPORTADA:FAZENDA_PUBLICA"],
    ["Defensoria", { exceptions: ["DEFENSORIA_PUBLICA" as const] }, "EXCECAO_NAO_SUPORTADA:DEFENSORIA_PUBLICA"],
    ["regime não cível", { regime: "OUTRO" as const }, "REGIME_NAO_SUPORTADO"],
    ["outro tribunal", { tribunal: "TJSP" }, "TRIBUNAL_NAO_SUPORTADO"],
  ])("%s retorna UNSUPPORTED_RULE sem vencimento", (_n, over, reason) => {
    const r = calculateDeadline(input("2026-02-02", 5, over), cal);
    expect(r).toMatchObject({ validationStatus: "UNSUPPORTED_RULE", suggestedDueDate: null, isFinal: false });
    expect(r.reasons).toContain(reason);
  });

  it("rejeita quantidade e unidade inválidas e datas inexistentes", () => {
    const codeOf = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as DomainError).code;
      }
      return "NO_ERROR";
    };
    expect(codeOf(() => calculateDeadline(input("2026-02-02", 0), cal))).toBe("INVALID_INPUT");
    expect(codeOf(() => calculateDeadline(input("2026-02-02", 2.5), cal))).toBe("INVALID_INPUT");
    expect(codeOf(() => calculateDeadline(input("2026-02-02", 366), cal))).toBe("INVALID_INPUT");
    expect(codeOf(() => calculateDeadline(input("2026-02-02", 5, { unit: "HORAS" as never }), cal))).toBe("INVALID_INPUT");
    expect(codeOf(() => calculateDeadline(input("2026-02-30", 5), cal))).toBe("INVALID_DATE");
  });

  it("publicação informada divergente do cálculo exige revisão; ciência informada não altera o início", () => {
    const diverge = calculateDeadline(input("2026-02-02", 5, { publicationDate: "2026-02-02" }), cal);
    expect(diverge.validationStatus).toBe("REQUIRES_REVIEW");
    expect(diverge.reasons).toContain("PUBLICACAO_INFORMADA_DIVERGE_DO_CALCULO");
    const ok = calculateDeadline(input("2026-02-02", 5, { publicationDate: "2026-02-03", acknowledgmentDate: "2026-02-02" }), cal);
    expect(ok).toMatchObject({ validationStatus: "SUGGESTED", suggestedDueDate: "2026-02-10" });
    expect(ok.warnings.join(" ")).toContain("Ciência");
  });

  it("fronteira de fuso: instante 01:30Z de 02/02 é 01/02 (domingo) em Brasília e publica na segunda", () => {
    const r = calculateDeadline(input("2026-02-02T01:30:00Z", 5), cal);
    expect(r.availabilityDate).toBe("2026-02-01");
    expect(r.publicationDate).toBe("2026-02-02");
    expect(r.warnings.join(" ")).toContain("não é dia de expediente");
  });

  it("é determinístico e sempre marcado como não final", () => {
    const a = calculateDeadline(input("2026-02-02", 15), cal);
    const b = calculateDeadline(input("2026-02-02", 15), cal);
    expect(a).toEqual(b);
    expect(a.calcVersion).toBe(CALC_VERSION);
    expect(a.isFinal).toBe(false);
  });
});
