import { describe, expect, it } from "vitest";
import { identifyDeadlineCandidate, type PublicationInput } from "./candidates";

/**
 * Calibração do extrator após análise individual de publicações reais já coletadas. Os textos abaixo são SINTÉTICOS (só a
 * forma do problema foi preservada). Cada caso documenta um falso positivo ou falso negativo concreto; nenhum deles existe
 * para aumentar o número de vencimentos: onde um prazo passa a ser reconhecido ele segue exigindo revisão humana.
 */
const pub = (text: string | null, over: Partial<PublicationInput> = {}): PublicationInput => ({
  publicationRef: "9001",
  processNumber: "00000000020268070001",
  availabilityDate: "2026-02-02",
  communicationType: "Intimação",
  text,
  confidentiality: "PUBLIC",
  ...over,
});

describe("falsos negativos corrigidos (prazo explícito que era descartado)", () => {
  it("'Prazo: 5 (cinco) dias.' (forma de certidão de intimação) é reconhecido", () => {
    const c = identifyDeadlineCandidate(pub("Certifico que, por determinação do Juízo, fica a parte REQUERIDA intimada sobre petição de ID 1. Prazo: 5 (cinco) dias. Diretor de Secretaria."));
    expect(c.status).toBe("EXPLICIT_DURATION");
    expect(c.proposedCalculation?.quantity).toBe(5);
    expect(c.reviewReasons).toContain("ALVO_DO_PRAZO_NAO_VERIFICADO"); // continua sujeito a revisão
  });

  it("assunto 'prescrição' no OBJETO da manifestação não anula o prazo de 15 dias", () => {
    const c = identifyDeadlineCandidate(pub("O feito está sem movimentação desde março, intimem-se as partes para, no prazo de 15 (quinze) dias, se manifestarem sobre a ocorrência de prescrição intercorrente."));
    expect(c.status).toBe("EXPLICIT_DURATION");
    expect(c.durations[0]).toMatchObject({ quantity: 15, negativeContext: false });
  });

  it("controles negativos continuam valendo: prazo prescricional, decurso e multa não viram prazo", () => {
    for (const t of [
      "O prazo prescricional de 5 anos já foi superado.",
      "Decorreram 15 dias sem manifestação, operando-se a preclusão.",
      "Fixo multa diária de R$ 100,00 por 30 dias.",
      "A prescrição ocorre em 5 dias segundo a tese, nos termos do art. 1 do estatuto.",
    ]) {
      const c = identifyDeadlineCandidate(pub(t));
      expect(c.proposedCalculation, t).toBeNull();
      expect(c.status, t).not.toBe("EXPLICIT_DURATION");
    }
  });

  it("'já considerada a dobra legal' não é decurso, mas é prazo em dobro: regra não suportada", () => {
    const c = identifyDeadlineCandidate(pub("Intime-se o exequente para que, no prazo de 10 dias, já considerada a dobra legal, promova a imputação do valor."));
    expect(c.status).toBe("UNSUPPORTED_RULE");
    expect(c.reviewReasons).toContain("REGRA_FORA_DO_ESCOPO:PRAZO_EM_DOBRO");
    expect(c.proposedCalculation).toBeNull();
  });

  it("texto HTML codificado (entidades) é decodificado antes da análise", () => {
    const c = identifyDeadlineCandidate(pub("<p>Intime-se a parte para manifesta&ccedil;&atilde;o no prazo de 10 dias.</p>"));
    expect(c.status).toBe("EXPLICIT_DURATION");
    const d = identifyDeadlineCandidate(pub("Fica a parte intimada pessoalmente para, no prazo de 5 dias, pagar. A intima&ccedil;&atilde;o pessoal &eacute; obrigat&oacute;ria."));
    expect(d.status).toBe("UNSUPPORTED_RULE"); // "intimação pessoal" só é vista após decodificar
  });
});

describe("falsos positivos corrigidos (duração que NÃO pode virar vencimento)", () => {
  it("prazo condicionado a evento futuro exige revisão, não cálculo a partir da disponibilização", () => {
    for (const t of [
      "Apresentado o cálculo, intimem-se as partes para manifestação no prazo comum de 5 dias.",
      "Efetivada a transferência, intime-se o exequente para que, no prazo de 10 dias, promova a imputação.",
      "Com a juntada do laudo, intimem-se as partes para se manifestarem em 15 dias.",
    ]) {
      const c = identifyDeadlineCandidate(pub(t));
      expect(c.status, t).toBe("REQUIRES_REVIEW");
      expect(c.reviewReasons, t).toContain("PRAZO_CONDICIONADO_A_EVENTO");
      expect(c.proposedCalculation, t).toBeNull();
    }
  });

  it("prazo sem condição na mesma frase continua explícito (a condição de outra frase não contamina)", () => {
    const c = identifyDeadlineCandidate(pub("Apresentado o cálculo pela contadoria. Intimem-se as partes para, no prazo comum de 5 dias, informar se concordam."));
    expect(c.status).toBe("EXPLICIT_DURATION");
  });

  it("mera menção a citação/carga/mandado no histórico, sem duração, não vira regra não suportada", () => {
    const c = identifyDeadlineCandidate(pub("Sentença. O réu foi citado com hora certa. Os autos estiveram em carga ao advogado e foi expedido mandado de busca. Julgo procedente o pedido. Não houve manifestação sobre o excesso de prazo."));
    expect(c.status).not.toBe("UNSUPPORTED_RULE");
    expect(c.proposedCalculation).toBeNull();
    expect(c.reviewReasons.some((r) => r.startsWith("MENCAO_REGRA_FORA_DO_ESCOPO:"))).toBe(true); // a menção fica registrada
  });

  it("mas citação/intimação pessoal/edital COM duração continuam sendo regra não suportada", () => {
    expect(identifyDeadlineCandidate(pub("Cite-se o réu para contestar no prazo de 15 dias.")).status).toBe("UNSUPPORTED_RULE");
    expect(identifyDeadlineCandidate(pub("Manifeste-se em 5 dias.", { communicationType: "Edital" })).status).toBe("UNSUPPORTED_RULE");
  });

  it("duração em horas relativa a sessão (ex.: 'até 48 horas antes') não é prazo em dias", () => {
    const c = identifyDeadlineCandidate(pub("O pedido de sustentação oral deve ser feito em até 48 (quarenta e oito) horas antes do início da sessão."));
    expect(c.proposedCalculation).toBeNull();
    expect(c.status).not.toBe("EXPLICIT_DURATION");
  });
});
