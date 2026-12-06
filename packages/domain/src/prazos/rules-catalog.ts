import type { ActKind } from "./acts";
import type { LegalBasisRef } from "./engine";

/**
 * Catálogo versionado de regras jurídicas. Cada regra declara a fonte oficial, a data de consulta e um ESTADO de verificação.
 * Nesta etapa o catálogo só produz AVISOS INFORMATIVOS: nenhuma regra recursal produz vencimento sugerido (`SUGGESTED`),
 * porque o DJEN não informa sucumbência, habilitação nem se a decisão foi proferida em audiência.
 *
 * Fonte dos recursos: texto consolidado do CPC no portal da Câmara dos Deputados (consulta em 18/11/2026). A redação original
 * (DOU 17/03/2015) não foi comparada; a revisão jurídica deve conferir antes de qualquer promoção para produção.
 */
export const RULE_CATALOG_VERSION = "prazos-rules@1.0.0";
export const RULE_CONSULTED_AT = "2026-11-18";

export type RuleStatus = "CONFIRMADA_FONTE_CONSOLIDADA" | "PENDENTE_JURIDICO" | "BLOQUEADA";

export type LegalRule = {
  id: string;
  status: RuleStatus;
  title: string;
  /** Atos que disparam o AVISO automaticamente. Vazio = só com enquadramento humano (nenhum aviso automático). */
  triggerActs: ActKind[];
  quantity: number | null;
  /** O cálculo da janela potencial usa só dias úteis (CPC art. 219). */
  unit: "DIAS_UTEIS" | null;
  /** Janela potencial pode ser calculada e exibida (só no detalhe, rotulada como informativa). */
  windowAllowed: boolean;
  basis: LegalBasisRef[];
  /** Fatos que o DJEN NÃO fornece e que impedem tratar a janela como prazo. */
  missingFacts: string[];
  blockedReason?: string;
};

const CAMARA = "https://www2.camara.leg.br/legin/fed/lei/2015/lei-13105-16-marco-2015-780273-normaatualizada-pl.html";
const CPC = "CPC (Lei 13.105/2015), texto consolidado (Câmara dos Deputados)";
const b = (article: string, note: string): LegalBasisRef => ({ norm: CPC, article, url: CAMARA, note });
const ART219: LegalBasisRef = { norm: "CPC (Lei 13.105/2015)", article: "art. 219", url: "https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2015/lei/l13105compilada.htm", note: "Na contagem de prazo em dias, computam-se somente os dias úteis." };

export const LEGAL_RULES: readonly LegalRule[] = [
  {
    id: "REC_APELACAO", status: "CONFIRMADA_FONTE_CONSOLIDADA", title: "Apelação contra sentença", triggerActs: ["SENTENCA"], quantity: 15, unit: "DIAS_UTEIS", windowAllowed: true,
    basis: [b("art. 1.009, caput", "Da sentença cabe apelação."), b("art. 1.003, §5º", "Exceto embargos de declaração, o prazo para interpor recursos e responder-lhes é de 15 dias."), ART219],
    missingFacts: ["SUCUMBENCIA_DA_PARTE", "DESTINATARIO_CONFIRMADO", "SENTENCA_NAO_PROFERIDA_EM_AUDIENCIA (art. 1.003, §1º)", "FERIADO_LOCAL_COMPROVADO (art. 1.003, §6º)"],
  },
  {
    id: "REC_EMBARGOS_DECLARACAO_ACORDAO", status: "CONFIRMADA_FONTE_CONSOLIDADA", title: "Embargos de declaração contra acórdão", triggerActs: ["ACORDAO_OU_EMENTA"], quantity: 5, unit: "DIAS_UTEIS", windowAllowed: false,
    basis: [b("art. 1.023, caput", "Embargos de declaração no prazo de 5 dias."), b("art. 1.026, caput", "Os embargos interrompem o prazo para outros recursos."), ART219],
    missingFacts: ["EQUIVALENCIA_ENTRE_PUBLICACAO_DA_EMENTA_E_INTIMACAO_DO_ACORDAO", "OMISSAO_CONTRADICAO_OU_OBSCURIDADE_NO_JULGADO", "DESTINATARIO_CONFIRMADO"],
    blockedReason: "Sem data: não foi confirmado que a publicação da ementa equivale à intimação do acórdão.",
  },
  { id: "REC_CONTRARRAZOES_APELACAO", status: "CONFIRMADA_FONTE_CONSOLIDADA", title: "Contrarrazões de apelação", triggerActs: [], quantity: 15, unit: "DIAS_UTEIS", windowAllowed: false, basis: [b("art. 1.010, §1º", "O apelado é intimado para contrarrazões em 15 dias.")], missingFacts: ["INTIMACAO_ESPECIFICA", "DESTINATARIO_CONFIRMADO"] },
  { id: "REC_AGRAVO_INSTRUMENTO", status: "CONFIRMADA_FONTE_CONSOLIDADA", title: "Agravo de instrumento", triggerActs: [], quantity: 15, unit: "DIAS_UTEIS", windowAllowed: false, basis: [b("art. 1.015", "Rol de hipóteses (incisos I a XIII; XII vetado)."), b("art. 1.003, §5º", "15 dias.")], missingFacts: ["ENQUADRAMENTO_NO_ROL_DO_ART_1015"], blockedReason: "Só com enquadramento humano no rol do art. 1.015." },
  { id: "REC_AGRAVO_INTERNO", status: "CONFIRMADA_FONTE_CONSOLIDADA", title: "Agravo interno / agravo contra decisão unipessoal em tribunal", triggerActs: [], quantity: 15, unit: "DIAS_UTEIS", windowAllowed: false, basis: [b("art. 1.021", "Agravo interno contra decisão do relator."), b("art. 1.070", "15 dias para qualquer agravo contra decisão unipessoal em tribunal.")], missingFacts: ["DECISAO_UNIPESSOAL_EM_TRIBUNAL"], blockedReason: "Só com enquadramento humano (decisão unipessoal em tribunal)." },
  { id: "SUPLETIVO_ART_218_3", status: "CONFIRMADA_FONTE_CONSOLIDADA", title: "Prazo supletivo de 5 dias", triggerActs: [], quantity: 5, unit: "DIAS_UTEIS", windowAllowed: false, basis: [b("art. 218, §3º", "Sem preceito legal nem prazo do juiz, o prazo do ato a cargo da parte é de 5 dias.")], missingFacts: ["ATO_A_CARGO_DA_PARTE_DETERMINADO"], blockedReason: "Despacho sem ordem de ato a cargo da parte não gera prazo supletivo." },
  { id: "DOMICILIO_INTIMACAO_PESSOAL", status: "BLOQUEADA", title: "Domicílio Judicial Eletrônico e intimação pessoal", triggerActs: [], quantity: null, unit: null, windowAllowed: false, basis: [], missingFacts: ["TEXTO_COMPILADO_RES_CNJ_455"], blockedReason: "Texto compilado da Res. CNJ 455/2022 não verificado em fonte oficial (HTTP 403)." },
  { id: "PRAZO_EM_DOBRO_CALCULO", status: "BLOQUEADA", title: "Prazo em dobro (Fazenda, Defensoria, MP)", triggerActs: [], quantity: null, unit: null, windowAllowed: false, basis: [], missingFacts: ["PRERROGATIVA_DO_CLIENTE", "MARCO_DA_INTIMACAO_PESSOAL", "TEXTO_COMPILADO_RES_CNJ_455"], blockedReason: "Marco inicial é a intimação pessoal (Domicílio), dependente do texto da Res. CNJ 455." },
  { id: "CUMPRIMENTO_SENTENCA_523_525", status: "PENDENTE_JURIDICO", title: "Pagamento voluntário e impugnação (arts. 523 e 525)", triggerActs: [], quantity: null, unit: null, windowAllowed: false, basis: [], missingFacts: ["TEXTO_LITERAL_ARTS_523_525"], blockedReason: "Só resumo automático lido; texto literal não verificado." },
  { id: "RESP_RE_AGRAVO_STJ_STF", status: "PENDENTE_JURIDICO", title: "Recurso especial, extraordinário e agravo (arts. 1.029 a 1.042)", triggerActs: [], quantity: null, unit: null, windowAllowed: false, basis: [], missingFacts: ["TEXTO_LITERAL_ARTS_1029_A_1042"], blockedReason: "Não lidos; a Lei 15.484/2026 alterou os arts. 1.030 e 1.042." },
];

export function ruleById(id: string): LegalRule | undefined {
  return LEGAL_RULES.find((r) => r.id === id);
}

/** Regras que geram aviso AUTOMÁTICO para o tipo de ato. Regra bloqueada/pendente nunca gera aviso. */
export function automaticNoticesFor(act: ActKind): LegalRule[] {
  return LEGAL_RULES.filter((r) => r.status === "CONFIRMADA_FONTE_CONSOLIDADA" && r.triggerActs.includes(act));
}

export type InformativeNotice = {
  ruleId: string;
  ruleVersion: string;
  actKind: ActKind;
  title: string;
  /** Sempre `true`: não é prazo, não é sugestão de vencimento e nunca entra em alertas de vencimento. */
  informative: true;
  conditioned: true;
  quantity: number | null;
  unit: "DIAS_UTEIS" | null;
  windowAllowed: boolean;
  missingFacts: string[];
  basis: LegalBasisRef[];
  note: string;
};

export function buildNotice(rule: LegalRule, act: ActKind): InformativeNotice {
  return {
    ruleId: rule.id, ruleVersion: RULE_CATALOG_VERSION, actKind: act, title: rule.title, informative: true, conditioned: true,
    quantity: rule.quantity, unit: rule.unit, windowAllowed: rule.windowAllowed, missingFacts: rule.missingFacts, basis: rule.basis,
    note: rule.blockedReason ?? "Janela potencial informativa e condicionada: não representa prazo confirmado.",
  };
}
