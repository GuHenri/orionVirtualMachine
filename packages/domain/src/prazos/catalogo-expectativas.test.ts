import { describe, expect, it } from "vitest";
import { DomainError } from "../errors";
import { classifyAct } from "./acts";
import { identifyDeadlineCandidate, type PublicationInput } from "./candidates";
import { assertExpectationTransition, canMaterializeDeadline, CONDITION_STARTS_COUNT, detectConditionKind, marcoEventKindFor, type TransitionContext } from "./expectations";
import { automaticNoticesFor, LEGAL_RULES, RULE_CATALOG_VERSION, ruleById } from "./rules-catalog";

const pub = (text: string | null, over: Partial<PublicationInput> = {}): PublicationInput => ({
  publicationRef: "7001", processNumber: "00000000020268070001", availabilityDate: "2026-02-02", communicationType: "Intimação", text, confidentiality: "PUBLIC", ...over,
});
const codeOf = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as DomainError).code; } return "NO_ERROR"; };

describe("tipo de ato e catálogo de regras", () => {
  it("classifica o ato só pelo tipo de documento; tipo desconhecido não presume nada", () => {
    expect(classifyAct("Sentença")).toBe("SENTENCA");
    expect(classifyAct("Ementa")).toBe("ACORDAO_OU_EMENTA");
    expect(classifyAct("Acórdão")).toBe("ACORDAO_OU_EMENTA");
    expect(classifyAct("Decisão")).toBe("DECISAO");
    expect(classifyAct("Despacho")).toBe("DESPACHO");
    expect(classifyAct("Pauta de Julgamento")).toBe("PAUTA_OU_EDITAL");
    expect(classifyAct(null)).toBe("DESCONHECIDO");
  });

  it("só regras CONFIRMADAS geram aviso automático e só para sentença e acórdão; despacho e decisão não geram", () => {
    expect(automaticNoticesFor("SENTENCA").map((r) => r.id)).toEqual(["REC_APELACAO"]);
    expect(automaticNoticesFor("ACORDAO_OU_EMENTA").map((r) => r.id)).toEqual(["REC_EMBARGOS_DECLARACAO_ACORDAO"]);
    for (const act of ["DESPACHO", "DECISAO", "CERTIDAO", "PAUTA_OU_EDITAL", "OUTRO", "DESCONHECIDO"] as const) expect(automaticNoticesFor(act), act).toEqual([]);
  });

  it("regras dependentes da Res. CNJ 455 e as não verificadas ficam BLOQUEADAS/PENDENTES e nunca geram aviso", () => {
    for (const id of ["DOMICILIO_INTIMACAO_PESSOAL", "PRAZO_EM_DOBRO_CALCULO"]) expect(ruleById(id)!.status).toBe("BLOQUEADA");
    for (const id of ["CUMPRIMENTO_SENTENCA_523_525", "RESP_RE_AGRAVO_STJ_STF"]) expect(ruleById(id)!.status).toBe("PENDENTE_JURIDICO");
    expect(LEGAL_RULES.filter((r) => r.status !== "CONFIRMADA_FONTE_CONSOLIDADA").every((r) => r.triggerActs.length === 0)).toBe(true);
    expect(LEGAL_RULES.every((r) => r.status === "CONFIRMADA_FONTE_CONSOLIDADA" ? r.basis.length > 0 : true)).toBe(true);
  });

  it("embargos de declaração contra acórdão: aviso SEM janela de data (equivalência da ementa não confirmada)", () => {
    expect(ruleById("REC_EMBARGOS_DECLARACAO_ACORDAO")!.windowAllowed).toBe(false);
    expect(ruleById("REC_APELACAO")!.windowAllowed).toBe(true);
  });
});

describe("avisos recursais nos candidatos (informativos, nunca vencimento)", () => {
  it("sentença sem prazo expresso vira POTENTIAL com aviso de apelação condicionado; sem cálculo proposto", () => {
    const c = identifyDeadlineCandidate(pub("Julgo procedente o pedido. Condeno o réu ao pagamento das custas.", { documentType: "Sentença" }));
    expect(c.status).toBe("POTENTIAL");
    expect(c.ruleId).toBe("ATO_RECORRIVEL_SEM_PRAZO_EXPRESSO");
    expect(c.proposedCalculation).toBeNull();
    expect(c.notices).toHaveLength(1);
    expect(c.notices[0]).toMatchObject({ ruleId: "REC_APELACAO", ruleVersion: RULE_CATALOG_VERSION, informative: true, conditioned: true, quantity: 15, unit: "DIAS_UTEIS", windowAllowed: true });
    expect(c.notices[0]!.missingFacts.join(" ")).toMatch(/SUCUMBENCIA/);
  });

  it("ementa de acórdão: aviso de embargos sem janela; despacho e decisão sem prazo: nenhum aviso (continua sem candidato)", () => {
    const e = identifyDeadlineCandidate(pub("Ementa: apelação cível. Recurso desprovido.", { documentType: "Ementa" }));
    expect(e.notices[0]).toMatchObject({ ruleId: "REC_EMBARGOS_DECLARACAO_ACORDAO", windowAllowed: false });
    for (const documentType of ["Despacho", "Decisão"]) {
      const c = identifyDeadlineCandidate(pub("Intime-se.", { documentType }));
      expect(c.status, documentType).toBe("NO_DEADLINE_IDENTIFIED");
      expect(c.notices, documentType).toEqual([]);
    }
  });

  it("não presume: sentença com prazo explícito aproveitável não recebe aviso recursal (o prazo explícito manda)", () => {
    const c = identifyDeadlineCandidate(pub("Sentença. Intime-se a parte autora para, no prazo de 15 dias, emendar a petição, sob pena de extinção.", { documentType: "Sentença" }));
    expect(c.status).toBe("EXPLICIT_DURATION");
    expect(c.notices).toEqual([]);
  });

  it("segredo de justiça: teor não analisado, nenhum aviso", () => {
    const c = identifyDeadlineCandidate(pub("Julgo procedente.", { documentType: "Sentença", confidentiality: "RESTRICTED" }));
    expect(c.notices).toEqual([]);
    expect(c.status).toBe("REQUIRES_REVIEW");
  });

  it("sem documentType nada é presumido a partir do texto", () => {
    expect(identifyDeadlineCandidate(pub("Julgo procedente o pedido.")).notices).toEqual([]);
  });
});

describe("destinatário no candidato", () => {
  it("sem dados de destinatário informados, não acrescenta motivo; com dados e sem declaração, exige revisão do destinatário", () => {
    const t = "Intime-se a parte requerida para, no prazo de 5 dias, manifestar-se.";
    expect(identifyDeadlineCandidate(pub(t)).recipient.class).toBe("UNIDENTIFIED");
    expect(identifyDeadlineCandidate(pub(t)).reviewReasons).not.toContain("DESTINATARIO_NAO_CONFIRMADO");
    const c = identifyDeadlineCandidate(pub(t, { recipientPoles: ["P"], monitoredAdvocateMatched: true }));
    expect(c.recipient.class).toBe("PROBABLE");
    expect(c.reviewReasons).toEqual(expect.arrayContaining(["DESTINATARIO_NAO_CONFIRMADO", "DESTINATARIO:PROBABLE"]));
    const ok = identifyDeadlineCandidate(pub(t, { recipientPoles: ["P"], monitoredAdvocateMatched: true, declaredPole: "PASSIVO" }));
    expect(ok.recipient.class).toBe("CONFIRMED");
    expect(ok.reviewReasons).not.toContain("DESTINATARIO_NAO_CONFIRMADO");
    expect(ok.applicability).toBe("NOT_VERIFIED"); // CONFIRMED não confirma o prazo
  });

  it("ordem dirigida ao exequente com único destinatário passivo: terceiro", () => {
    const c = identifyDeadlineCandidate(pub("Intime-se o exequente para que, no prazo de 10 dias, promova o pagamento.", { recipientPoles: ["P"], monitoredAdvocateMatched: true }));
    expect(c.recipient.class).toBe("THIRD_PARTY");
  });
});

describe("expectativas de prazo condicionado", () => {
  it("o extrator registra a expectativa (tipo de evento e marco esperado) sem calcular nem inventar data", () => {
    const c = identifyDeadlineCandidate(pub("Apresentado o cálculo, intimem-se as partes para manifestação no prazo comum de 5 dias."));
    expect(c.status).toBe("REQUIRES_REVIEW");
    expect(c.expectation).toEqual({ conditionKind: "CALCULO_APRESENTADO", expectedMarco: "INTIMACAO_SUBSEQUENTE" });
    expect(c.proposedCalculation).toBeNull();
    expect(identifyDeadlineCandidate(pub("Intime-se a parte para, no prazo de 5 dias, emendar a inicial.")).expectation).toBeNull();
  });

  it("classifica o evento condicionante", () => {
    expect(detectConditionKind("com a juntada do laudo pericial")).toBe("PERICIA_REALIZADA");
    expect(detectConditionKind("apresentado o calculo pela contadoria")).toBe("CALCULO_APRESENTADO");
    expect(detectConditionKind("com a juntada do comprovante")).toBe("JUNTADA_DOCUMENTO");
    expect(detectConditionKind("apos a ciencia efetiva")).toBe("CIENCIA_EFETIVA");
    expect(detectConditionKind("quando for oportuno")).toBe("OUTRO");
  });

  const ev = (over: Partial<TransitionContext> = {}): TransitionContext => ({ evidenceKind: "DJEN_PUBLICATION", evidenceRef: "pub-9", eventDate: "2026-03-10", confirmedByHuman: true, ...over });

  it("máquina de estados: proposta exige evidência; confirmação exige pessoa, evidência e data; estados finais não voltam", () => {
    expect(() => assertExpectationTransition("WAITING_EVENT", "EVENT_PROPOSED", ev())).not.toThrow();
    expect(codeOf(() => assertExpectationTransition("WAITING_EVENT", "EVENT_PROPOSED", ev({ evidenceRef: null })))).toBe("EVIDENCE_REQUIRED");
    expect(codeOf(() => assertExpectationTransition("WAITING_EVENT", "EVENT_CONFIRMED", ev()))).toBe("INVALID_TRANSITION");
    expect(() => assertExpectationTransition("EVENT_PROPOSED", "EVENT_CONFIRMED", ev())).not.toThrow();
    expect(codeOf(() => assertExpectationTransition("EVENT_PROPOSED", "EVENT_CONFIRMED", ev({ confirmedByHuman: false })))).toBe("HUMAN_REQUIRED");
    expect(codeOf(() => assertExpectationTransition("EVENT_PROPOSED", "EVENT_CONFIRMED", ev({ eventDate: null })))).toBe("EVIDENCE_REQUIRED");
    for (const final of ["EVENT_CONFIRMED", "EXPIRED", "DISMISSED"] as const) expect(codeOf(() => assertExpectationTransition(final, "WAITING_EVENT", ev())), final).toBe("INVALID_TRANSITION");
  });

  it("movimentação do DataJud é só indício: pode ser proposta, nunca marco confirmado", () => {
    expect(() => assertExpectationTransition("WAITING_EVENT", "EVENT_PROPOSED", ev({ evidenceKind: "DATAJUD_MOVEMENT_INDICATION", evidenceRef: "mov:85" }))).not.toThrow();
    expect(codeOf(() => assertExpectationTransition("EVENT_PROPOSED", "EVENT_CONFIRMED", ev({ evidenceKind: "DATAJUD_MOVEMENT_INDICATION" })))).toBe("DATAJUD_IS_INDICATION_ONLY");
  });

  it("o prazo só pode ser calculado com marco comprovado, confirmado por pessoa e sem depender de indício do DataJud", () => {
    const base = { status: "EVENT_CONFIRMED" as const, expectedMarco: "INTIMACAO_SUBSEQUENTE" as const, marcoEventKind: "INTIMACAO_POSTERIOR" as const, evidenceKind: "DJEN_PUBLICATION" as const, evidenceRef: "pub-9", eventDate: "2026-03-10" };
    expect(canMaterializeDeadline(base)).toEqual({ ok: true, reason: "MARCO_COMPROVADO" });
    expect(canMaterializeDeadline({ ...base, status: "WAITING_EVENT" }).ok).toBe(false);
    expect(canMaterializeDeadline({ ...base, status: "EVENT_PROPOSED" }).ok).toBe(false);
    expect(canMaterializeDeadline({ ...base, eventDate: null }).ok).toBe(false);
    expect(canMaterializeDeadline({ ...base, evidenceKind: "DATAJUD_MOVEMENT_INDICATION" })).toEqual({ ok: false, reason: "DATAJUD_E_APENAS_INDICIO" });
  });

  it("caso G: 'cálculo apresentado' (condição) NÃO é 'intimação posterior realizada' (marco): comprovar a condição não inicia a contagem", () => {
    expect(CONDITION_STARTS_COUNT).toBe(false);
    expect(marcoEventKindFor("INTIMACAO_SUBSEQUENTE")).toBe("INTIMACAO_POSTERIOR");
    expect(marcoEventKindFor("NAO_DETERMINADO")).toBeNull();
    const waiting = { status: "WAITING_EVENT" as const, expectedMarco: "INTIMACAO_SUBSEQUENTE" as const, marcoEventKind: null, evidenceKind: null, evidenceRef: null, eventDate: null };
    // condição comprovada por pessoa, mas nenhum marco: nada é calculado
    expect(canMaterializeDeadline({ ...waiting, conditionStatus: "CONFIRMED_BY_HUMAN" })).toEqual({ ok: false, reason: "CONDICAO_COMPROVADA_MAS_MARCO_NAO_CONFIRMADO" });
    // a data do cálculo apresentado NÃO pode ser usada como marco quando o esperado é a intimação posterior
    const calcAsMarco = { status: "EVENT_CONFIRMED" as const, expectedMarco: "INTIMACAO_SUBSEQUENTE" as const, marcoEventKind: "DATA_DO_EVENTO" as const, evidenceKind: "HUMAN_DECLARED" as const, evidenceRef: "juntada-do-calculo", eventDate: "2026-03-10" };
    expect(canMaterializeDeadline(calcAsMarco)).toEqual({ ok: false, reason: "EVENTO_NAO_E_O_MARCO_ESPERADO" });
    // marco não determinado: nem a pessoa pode materializar sem informar o tipo do evento
    expect(canMaterializeDeadline({ ...calcAsMarco, expectedMarco: "NAO_DETERMINADO", marcoEventKind: null })).toEqual({ ok: false, reason: "MARCO_NAO_DETERMINADO" });
    expect(canMaterializeDeadline({ ...calcAsMarco, marcoEventKind: "INTIMACAO_POSTERIOR", evidenceRef: "pub-intimacao-posterior" }).ok).toBe(true);
  });
});
