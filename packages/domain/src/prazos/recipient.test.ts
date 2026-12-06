import { describe, expect, it } from "vitest";
import { assessRecipient, detectTextAddressee, poleFromDjenCode, type RecipientInput } from "./recipient";

const base: RecipientInput = { identityMatched: true, recipientPoles: ["PASSIVO"], textAddressee: "DESCONHECIDO", declaredPole: "PASSIVO" };
const a = (over: Partial<RecipientInput>) => assessRecipient({ ...base, ...over });

describe("classificação do destinatário por evidências", () => {
  it("CONFIRMED exige as quatro evidências juntas: identidade, polo determinado pela publicação, sem contradição e declaração concordante", () => {
    const r = a({});
    expect(r.class).toBe("CONFIRMED");
    expect(r.evidence).toMatchObject({ identityMatched: true, polePublicationDetermined: true, declarationPresent: true, declarationConsistent: true });
  });

  it("a presença da OAB (identidade) sozinha NUNCA confirma", () => {
    expect(a({ declaredPole: null }).class).toBe("PROBABLE");
    expect(a({ declaredPole: null, recipientPoles: ["ATIVO", "PASSIVO"] }).class).toBe("UNIDENTIFIED");
  });

  it("a declaração humana de polo sozinha NUNCA confirma: sem a identidade na publicação não há destinatário", () => {
    expect(a({ identityMatched: false }).class).toBe("UNIDENTIFIED");
    expect(a({ identityMatched: null }).class).toBe("UNIDENTIFIED");
    expect(a({ identityMatched: null }).reasons).toContain("IDENTIDADE_MONITORADA_NAO_CONFIGURADA");
  });

  it("polos mistos: só a declaração resolve, e então é no máximo PROBABLE (a publicação não determina o polo)", () => {
    expect(a({ recipientPoles: ["ATIVO", "PASSIVO"], declaredPole: "ATIVO" })).toMatchObject({ class: "PROBABLE", reasons: ["POLO_SO_PELA_DECLARACAO_HUMANA"] });
  });

  it("prazo comum às partes com polos mistos e declaração concordante: CONFIRMED", () => {
    expect(a({ recipientPoles: ["ATIVO", "PASSIVO"], textAddressee: "COMUM", declaredPole: "ATIVO" }).class).toBe("CONFIRMED");
  });

  it("ordem dirigida ao polo oposto é prazo de TERCEIRO, não do advogado monitorado", () => {
    expect(a({ recipientPoles: ["PASSIVO"], textAddressee: "ATIVO", declaredPole: null })).toMatchObject({ class: "THIRD_PARTY", reasons: ["TEXTO_DIRIGE_A_ORDEM_AO_POLO_OPOSTO"] });
    expect(a({ recipientPoles: ["ATIVO", "PASSIVO"], textAddressee: "ATIVO", declaredPole: "PASSIVO" }).class).toBe("THIRD_PARTY");
  });

  it("polo declarado que não consta entre os destinatários: CONFLICTING", () => {
    expect(a({ recipientPoles: ["PASSIVO"], declaredPole: "ATIVO" })).toMatchObject({ class: "CONFLICTING" });
  });

  it("destinatários só terceiros: THIRD_PARTY (a menos que a declaração diga que o representado é terceiro)", () => {
    expect(a({ recipientPoles: ["TERCEIRO"], declaredPole: null }).class).toBe("THIRD_PARTY");
    expect(a({ recipientPoles: ["TERCEIRO"], declaredPole: "TERCEIRO" }).class).toBe("CONFIRMED");
  });

  it("sem destinatários ou sem identidade configurada: UNIDENTIFIED, jamais CONFIRMED", () => {
    expect(a({ recipientPoles: [] }).class).toBe("UNIDENTIFIED");
  });

  it("a avaliação nunca carrega nomes: só enums e booleanos; o mapeamento dos códigos A/P/T é marcado como não verificado", () => {
    const r = a({});
    expect(JSON.stringify(r)).not.toMatch(/[A-Z]{3,}\s[A-Z]{3,}/);
    expect(r.evidence.poleCodeMappingUnverified).toBe(true);
    expect(poleFromDjenCode("a")).toBe("ATIVO");
    expect(poleFromDjenCode("X")).toBeNull();
    expect(poleFromDjenCode(5)).toBeNull();
  });
});

describe("dica de destinatário no texto (heurística, nunca decisiva)", () => {
  it.each([
    ["intime-se o exequente para que, no prazo de 10 dias, promova o pagamento.", "ATIVO"],
    ["fica a parte requerida intimada. prazo: 5 dias.", "PASSIVO"],
    ["intimem-se os exequentes e o executado para que, no prazo comum de 5 dias, informem.", "COMUM"],
    ["intimem-se as partes para manifestacao no prazo de 5 dias.", "COMUM"],
    ["nada a prover.", "DESCONHECIDO"],
    // sigla RE (recurso extraordinário) depois de normalizar não pode virar "ré"
    ["intime-se o autor para contrarrazoes ao re no prazo de 15 dias.", "ATIVO"],
    ["intime-se o recorrido para, no prazo de 15 dias, responder ao re n 123.", "DESCONHECIDO"],
    // "ré" com artigo continua sendo polo passivo
    ["intime-se a re para, no prazo de 5 dias, manifestar-se.", "PASSIVO"],
    ["fica intimada a parte re para pagamento no prazo de 15 dias.", "PASSIVO"],
    // fórmula de modelo do PJe: "a(s) parte(s) ré(s)" (a sigla RE nunca aparece com "(s)")
    ["intime-se a(s) parte(s) re(s) para pagar no prazo de 15 dias.", "PASSIVO"],
  ])("%s -> %s", (t, want) => {
    expect(detectTextAddressee(t)).toBe(want);
  });
});
