import { describe, expect, it } from "vitest";
import { conditionKindLabel, conditionStateLabel, effectLabel, excludedReasonLabel, humanizeCode, marcoLabel, marcoStateLabel, missingFactLabel, recipientReasonLabel, RECIPIENT_EXPLAIN, reviewReasonLabel } from "./labels";

// Nenhum código técnico (MAIÚSCULAS_COM_SUBLINHADO) pode chegar ao usuário, nem os desconhecidos.
const technical = /[A-Z]{2,}_[A-Z]/;

describe("rótulos em português", () => {
  it("humaniza códigos desconhecidos em frase, sem sublinhados nem caixa alta", () => {
    expect(humanizeCode("ALGUM_CODIGO_NOVO")).toBe("Algum codigo novo");
    expect(humanizeCode("")).toBe("");
  });

  it("fatos que faltam: rótulo claro, preserva a referência legal entre parênteses e trata o desconhecido", () => {
    expect(missingFactLabel("SUCUMBENCIA_DA_PARTE")).toMatch(/parte representada foi vencida \(sucumbência\)/);
    expect(missingFactLabel("SENTENCA_NAO_PROFERIDA_EM_AUDIENCIA (art. 1.003, §1º)")).toMatch(/audiência.*\(art\. 1\.003, §1º\)$/);
    expect(missingFactLabel("FATO_NOVO_QUALQUER")).toBe("Fato novo qualquer");
    for (const c of ["SUCUMBENCIA_DA_PARTE", "DESTINATARIO_CONFIRMADO", "EQUIVALENCIA_ENTRE_PUBLICACAO_DA_EMENTA_E_INTIMACAO_DO_ACORDAO", "TEXTO_COMPILADO_RES_CNJ_455"]) expect(missingFactLabel(c)).not.toMatch(technical);
  });

  it("condição e marco: linguagem que diferencia 'cálculo apresentado' de 'intimação posterior'", () => {
    expect(conditionKindLabel("CALCULO_APRESENTADO")).toBe("apresentação do cálculo");
    expect(conditionStateLabel("NOT_VERIFIED")).toBe("ainda não comprovada");
    expect(conditionStateLabel("CONFIRMED_BY_HUMAN")).toMatch(/não inicia a contagem/);
    expect(marcoLabel("INTIMACAO_SUBSEQUENTE")).toBe("intimação posterior (uma nova publicação)");
    expect(marcoStateLabel("WAITING_EVENT")).toBe("aguardando o evento");
    expect(conditionKindLabel("OUTRA_COISA")).not.toMatch(technical);
  });

  it("motivos de revisão: traduz, trata prefixos e omite os que só repetem a classe do destinatário", () => {
    expect(reviewReasonLabel("SIGILO_NAO_VERIFICADO")).toMatch(/sigilo do processo ainda não foi verificado/);
    expect(reviewReasonLabel("REGRA_FORA_DO_ESCOPO:EDITAL")).toBe("Regra fora do escopo do sistema: edital");
    expect(reviewReasonLabel("MENCAO_REGRA_FORA_DO_ESCOPO:CITACAO")).toMatch(/histórico menciona citação/);
    expect(reviewReasonLabel("ATO_RECORRIVEL:SENTENCA")).toMatch(/aviso informativo/);
    expect(reviewReasonLabel("DESTINATARIO:PROBABLE")).toBeNull();
    expect(reviewReasonLabel("MOTIVO_NOVO_DESCONHECIDO")).not.toMatch(technical);
  });

  it("evidências do destinatário, dias excluídos e efeitos do calendário em português", () => {
    expect(recipientReasonLabel("POLOS_MISTOS_SEM_DECLARACAO")).toMatch(/polos diferentes e não há polo declarado/);
    expect(recipientReasonLabel("EVIDENCIAS_CONSISTENTES_DE_DESTINATARIO")).toMatch(/não comprova habilitação/);
    expect(excludedReasonLabel("FIM_DE_SEMANA")).toBe("fim de semana");
    expect(excludedReasonLabel("SUSPENSAO_ART_220_CPC")).toMatch(/art\. 220/);
    expect(excludedReasonLabel("EVENTO:abc")).toMatch(/calendário forense/);
    expect(excludedReasonLabel("EVENTO:2026-aparecida")).not.toContain("aparecida"); // id interno do evento não vai para a tela
    expect(effectLabel("UNVERIFIED")).toBe("não comprovado");
    expect(effectLabel("SUSPENDS")).toBe("suspende");
  });

  it("cada classe de destinatário tem explicação que diz o que significa e, no confirmado, o que NÃO significa", () => {
    expect(Object.keys(RECIPIENT_EXPLAIN).sort()).toEqual(["CONFIRMED", "CONFLICTING", "PROBABLE", "THIRD_PARTY", "UNIDENTIFIED"]);
    expect(RECIPIENT_EXPLAIN.CONFIRMED).toMatch(/não comprova habilitação nos autos e não confirma o prazo/);
  });
});
