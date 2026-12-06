/**
 * Rótulos e explicações em português para os códigos técnicos devolvidos pela API de prazos. A tela nunca deve mostrar um código
 * cru ao usuário: códigos desconhecidos passam por `humanizeCode` (sem sublinhados, em frase), nunca ficam em MAIÚSCULAS.
 */
export function humanizeCode(code: string): string {
  const base = code.replace(/[_:]+/g, " ").trim().toLowerCase();
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : "";
}

/** "CODIGO (art. 1.003, §1º)" -> rótulo do código + o complemento entre parênteses. */
function withParen(code: string, map: Record<string, string>): string {
  const m = /^([A-Z0-9_:]+)(\s*\(.*\))?$/.exec(code.trim());
  if (!m) return code;
  const base = map[m[1]!] ?? humanizeCode(m[1]!);
  return `${base}${m[2] ?? ""}`;
}

export const POLE_LABEL: Record<string, string> = { ATIVO: "Polo ativo", PASSIVO: "Polo passivo", TERCEIRO: "Terceiro" };

const MISSING_FACT: Record<string, string> = {
  SUCUMBENCIA_DA_PARTE: "Se a parte representada foi vencida (sucumbência), o que o DJEN não informa",
  DESTINATARIO_CONFIRMADO: "Evidências consistentes de que a publicação é dirigida ao escritório",
  SENTENCA_NAO_PROFERIDA_EM_AUDIENCIA: "Se a sentença não foi proferida em audiência (nesse caso a intimação ocorre na própria audiência)",
  FERIADO_LOCAL_COMPROVADO: "Comprovação de feriado local, quando houver",
  EQUIVALENCIA_ENTRE_PUBLICACAO_DA_EMENTA_E_INTIMACAO_DO_ACORDAO: "Se a publicação da ementa equivale à intimação do acórdão (não confirmado)",
  OMISSAO_CONTRADICAO_OU_OBSCURIDADE_NO_JULGADO: "Se há omissão, contradição ou obscuridade no julgado",
  INTIMACAO_ESPECIFICA: "Uma intimação específica para essa manifestação",
  ENQUADRAMENTO_NO_ROL_DO_ART_1015: "Se a decisão se enquadra nas hipóteses do art. 1.015 do CPC",
  DECISAO_UNIPESSOAL_EM_TRIBUNAL: "Se a decisão é unipessoal em tribunal",
  ATO_A_CARGO_DA_PARTE_DETERMINADO: "Se foi determinado um ato a cargo da parte",
  TEXTO_COMPILADO_RES_CNJ_455: "Texto oficial compilado da Resolução CNJ 455/2022 (ainda não verificado)",
  PRERROGATIVA_DO_CLIENTE: "Se o cliente tem prerrogativa de prazo em dobro",
  MARCO_DA_INTIMACAO_PESSOAL: "A data da intimação pessoal",
  TEXTO_LITERAL_ARTS_523_525: "Texto oficial dos arts. 523 e 525 do CPC (ainda não verificado)",
  TEXTO_LITERAL_ARTS_1029_A_1042: "Texto oficial dos arts. 1.029 a 1.042 do CPC (ainda não verificado)",
};
export const missingFactLabel = (code: string) => withParen(code, MISSING_FACT);

const CONDITION_KIND: Record<string, string> = {
  CALCULO_APRESENTADO: "apresentação do cálculo",
  JUNTADA_DOCUMENTO: "juntada de documento",
  MANIFESTACAO_OUTRA_PARTE: "manifestação da outra parte",
  PERICIA_REALIZADA: "realização de perícia",
  INTIMACAO_ESPECIFICA: "intimação específica",
  CIENCIA_EFETIVA: "ciência efetiva",
  OUTRO: "outro evento",
};
export const conditionKindLabel = (c: string) => CONDITION_KIND[c] ?? humanizeCode(c).toLowerCase();

const CONDITION_STATE: Record<string, string> = {
  NOT_VERIFIED: "ainda não comprovada",
  EVIDENCE_PROPOSED: "evidência proposta, aguardando conferência de uma pessoa",
  CONFIRMED_BY_HUMAN: "confirmada por uma pessoa (mesmo assim, não inicia a contagem)",
};
export const conditionStateLabel = (c: string) => CONDITION_STATE[c] ?? humanizeCode(c).toLowerCase();

const MARCO: Record<string, string> = {
  INTIMACAO_SUBSEQUENTE: "intimação posterior (uma nova publicação)",
  DATA_DO_EVENTO: "data do próprio evento",
  NAO_DETERMINADO: "ainda não determinado",
};
export const marcoLabel = (c: string) => MARCO[c] ?? humanizeCode(c).toLowerCase();

const MARCO_STATE: Record<string, string> = {
  WAITING_EVENT: "aguardando o evento",
  EVENT_PROPOSED: "evento proposto, aguardando confirmação de uma pessoa",
  EVENT_CONFIRMED: "evento confirmado",
  EXPIRED: "expirado",
  DISMISSED: "descartado",
};
export const marcoStateLabel = (c: string) => MARCO_STATE[c] ?? humanizeCode(c).toLowerCase();

const RECIPIENT_REASON: Record<string, string> = {
  IDENTIDADE_MONITORADA_NAO_CONFIGURADA: "Nenhum advogado monitorado cadastrado (ou o chaveiro de identidade está indisponível)",
  ADVOGADO_MONITORADO_AUSENTE_NA_PUBLICACAO: "O advogado monitorado não consta na publicação",
  PUBLICACAO_SEM_DESTINATARIOS: "A publicação não informa destinatários",
  POLO_DECLARADO_AUSENTE_ENTRE_OS_DESTINATARIOS: "O polo declarado não consta entre os destinatários da publicação",
  TEXTO_DIRIGE_A_ORDEM_AO_POLO_OPOSTO: "O texto dirige a ordem ao polo oposto ao representado",
  DESTINATARIOS_SAO_TERCEIROS: "Os destinatários da publicação são terceiros",
  POLOS_MISTOS_SEM_DECLARACAO: "A publicação tem destinatários de polos diferentes e não há polo declarado",
  POLO_SO_PELA_DECLARACAO_HUMANA: "O polo só foi indicado por declaração de uma pessoa; a publicação não o determina",
  SEM_DECLARACAO_HUMANA_DE_POLO: "Ainda não há polo declarado por uma pessoa para este processo",
  EVIDENCIAS_CONSISTENTES_DE_DESTINATARIO: "As evidências são consistentes (não comprova habilitação nos autos)",
  VINCULOS_DIVERGENTES_PARA_O_PROCESSO: "Há vínculos divergentes para o mesmo processo",
};
export const recipientReasonLabel = (c: string) => RECIPIENT_REASON[c] ?? humanizeCode(c);

export const TEXT_ADDRESSEE_LABEL: Record<string, string> = {
  ATIVO: "o polo ativo",
  PASSIVO: "o polo passivo",
  COMUM: "as partes em conjunto (prazo comum)",
  DESCONHECIDO: "não identificado no texto",
};

const OUT_OF_SCOPE: Record<string, string> = {
  EDITAL: "edital",
  CITACAO: "citação",
  INTIMACAO_PESSOAL: "intimação pessoal",
  MANDADO: "mandado",
  PRAZO_EM_DOBRO: "prazo em dobro",
  DOMICILIO_JUDICIAL: "Domicílio Judicial Eletrônico",
  LITISCONSORCIO: "litisconsórcio",
};
const REVIEW_REASON: Record<string, string> = {
  ALVO_DO_PRAZO_NAO_VERIFICADO: "O texto não prova a quem o prazo se dirige",
  UNIDADE_NAO_INFORMADA_PRESUMIDA_UTIL_ART_219: "O texto não diz se são dias úteis ou corridos; foram presumidos dias úteis (CPC, art. 219)",
  DIAS_CORRIDOS_EXPLICITOS: "O texto fala em dias corridos",
  SIGILO_NAO_VERIFICADO: "O sigilo do processo ainda não foi verificado (RF09)",
  DESTINATARIO_NAO_CONFIRMADO: "O destinatário ainda não tem evidências consistentes",
  PRAZO_CONDICIONADO_A_EVENTO: "O prazo depende de um evento futuro e ainda não começou",
  MAIS_DE_UMA_DURACAO: "O texto traz mais de uma duração",
  DURACAO_EM_CONTEXTO_NAO_PRAZAL: "A duração aparece em contexto que não é prazo",
  PISTA_DE_PRAZO_SEM_DURACAO_EXPLICITA: "Há indício de prazo, mas sem duração explícita",
  SEM_EXPRESSAO_DE_PRAZO: "A duração não vem acompanhada de expressão de prazo",
  SEM_VERBO_DE_ATO_PROCESSUAL: "A duração não vem acompanhada de ato processual",
  QUANTIDADE_INCOMUM: "A quantidade de dias é incomum",
  NUMERO_E_EXTENSO_DIVERGEM: "O número e o extenso da duração divergem",
  POSSIVEL_PRAZO_EM_DOBRO: "Pode haver prazo em dobro (menção a Fazenda, Defensoria ou Ministério Público)",
  MENCAO_FAZENDA_DEFENSORIA_MP: "O texto menciona Fazenda, Defensoria ou Ministério Público",
  SEGREDO_DE_JUSTICA_RF09: "Processo em segredo de justiça: o teor não foi analisado",
  VINCULOS_DIVERGENTES_PARA_O_PROCESSO: "Há vínculos divergentes para o mesmo processo",
  CALENDAR_UPDATED_RESULT_DIFFERS: "O calendário foi atualizado e o resultado mudou",
  NEW_CALCULATION_DIFFERS: "Um novo cálculo difere do anterior",
};
/** Motivos de revisão do prazo (inclui prefixos com ":"). Os que só repetem a classe do destinatário são omitidos pela tela. */
export function reviewReasonLabel(code: string): string | null {
  if (code.startsWith("DESTINATARIO:")) return null;
  if (code.startsWith("REGRA_FORA_DO_ESCOPO:")) return `Regra fora do escopo do sistema: ${OUT_OF_SCOPE[code.split(":")[1]!] ?? humanizeCode(code.split(":")[1]!).toLowerCase()}`;
  if (code.startsWith("MENCAO_REGRA_FORA_DO_ESCOPO:")) return `O histórico menciona ${OUT_OF_SCOPE[code.split(":")[1]!] ?? humanizeCode(code.split(":")[1]!).toLowerCase()} (isso não define o prazo)`;
  if (code.startsWith("UNIDADE_FORA_DO_ESCOPO:")) return `Unidade de tempo fora do escopo do sistema: ${humanizeCode(code.split(":")[1]!).toLowerCase()}`;
  if (code.startsWith("ATO_RECORRIVEL:")) return "O ato pode abrir prazo de recurso (veja o aviso informativo)";
  return REVIEW_REASON[code] ?? humanizeCode(code);
}

const EXCLUDED: Record<string, string> = {
  FIM_DE_SEMANA: "fim de semana",
  SUSPENSAO_ART_220_CPC: "suspensão de 20/12 a 20/01 (CPC, art. 220)",
};
export function excludedReasonLabel(code: string): string {
  if (code.startsWith("EVENTO:")) return "feriado, recesso ou suspensão do calendário forense (veja a aba Calendário forense)";
  return EXCLUDED[code] ?? humanizeCode(code).toLowerCase();
}

export const EFFECT_LABEL: Record<string, string> = {
  UNVERIFIED: "não comprovado",
  NONE: "sem efeito",
  SUSPENDS: "suspende",
  NON_BUSINESS: "dia sem expediente",
};
export const effectLabel = (c: string) => EFFECT_LABEL[c] ?? humanizeCode(c).toLowerCase();

/** Classe do destinatário: o que ela SIGNIFICA (e o que não significa). */
export const RECIPIENT_EXPLAIN: Record<string, string> = {
  CONFIRMED: "As evidências disponíveis são consistentes com a publicação ser dirigida ao escritório. Isso não comprova habilitação nos autos e não confirma o prazo.",
  PROBABLE: "É provável que a publicação seja dirigida ao escritório, mas faltam evidências para tratá-la como consistente (por exemplo, o polo declarado por uma pessoa).",
  UNIDENTIFIED: "Não foi possível identificar a quem a publicação se dirige com os dados disponíveis.",
  THIRD_PARTY: "As evidências indicam que a ordem se dirige a outro polo ou a um terceiro, não ao escritório.",
  CONFLICTING: "Os dados disponíveis se contradizem (por exemplo, o polo declarado não consta entre os destinatários).",
};
