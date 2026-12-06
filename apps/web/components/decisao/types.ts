import type { AnalysisContextSelection, StoredAnalysisResult } from "@juridico-ia/contracts";

/** Espelho do `toView` da API de análises (`/v1/analises-processuais`). O teor nunca volta: só o resultado e a rastreabilidade. */
export type AnaliseStatus = "SOURCE_INCOMPLETE" | "REVIEW_REQUIRED" | "APPROVED" | "REJECTED" | "PUBLISHED" | "SUPERSEDED";

export type PrazoProvisorio = {
  candidateIndex: number;
  status: string;
  reasons: string[];
  calculation: { suggestedDueDate: string | null; validationStatus: string } | null;
  provisional: true;
  requiresHumanConfirmation: true;
};

export type AnaliseView = {
  id: string;
  numeroProcesso: string;
  status: AnaliseStatus;
  confidencialidade: "PUBLIC" | "UNKNOWN";
  origem: "IA";
  exigeRevisaoHumana: true;
  /** Formato atual (`format: "decision-support-v1"`) ou o anterior, das análises antigas. */
  resultado: StoredAnalysisResult;
  prazosProvisorios: PrazoProvisorio[];
  rastreabilidade: { inputSha256: string; modeloId: string; versaoDoPrompt: string };
  /** Tokens cobrados na geração (persistidos); ausente ou null em análises antigas e sem chamada ao provedor. */
  consumo?: Consumo | null;
  decisao: { decididoPor: string | null; decididoEm: string } | null;
  criadoPor: string;
  criadoEm: string;
  atualizadoEm: string;
};

/** Tokens cobrados pelo provedor numa geração. */
export type Consumo = { promptTokens: number | null; outputTokens: number | null; thinkingTokens: number | null; totalTokens: number | null };

/** Cota diária de análises com IA do escritório. */
export type Cota = { analisesHoje: number; limiteDiario: number; tokensHoje: number; limiteDeTokens: number };

/** Como o contexto automático foi montado (só contagens). */
export type ContextoUsado = AnalysisContextSelection;

/** Resposta da geração: `reaproveitada` quando uma análise idêntica recente foi devolvida sem nova chamada ao provedor. */
export type Geracao = { analise: AnaliseView; consumo?: Consumo | null; reaproveitada?: boolean; contexto?: ContextoUsado };

/** Processo acompanhado pelo escritório (espelho de `GET /v1/analises-processuais/processos`). Sem partes nem teor. */
export type ProcessoAcompanhado = {
  numeroProcesso: string;
  sigilo: "PUBLICO" | "NAO_VERIFICADO" | "SEGREDO_DE_JUSTICA";
  classe: string | null;
  orgaoJulgador: string | null;
  datajud: "NONE" | "PARTIAL" | "CONCLUSIVE" | "NOT_FOUND";
  movimentacoes: number;
  ultimaPublicacao: string | null;
  polos: ("ATIVO" | "PASSIVO" | "TERCEIRO")[];
  prazosRegistrados: number;
  /** Prazos extraídos que aguardam a conferência do advogado. */
  prazosAConferir?: number;
  ultimaAnalise: { id: string; status: AnaliseStatus; criadaEm: string } | null;
  podeAnalisar: boolean;
  /** Próximo vencimento aberto (motor de prazos ou adotado pelo advogado). */
  proximoPrazo: { data: string; confirmado: boolean } | null;
  /** Ação de maior prioridade sugerida pela IA na última análise válida (sujeita a revisão). */
  acaoSugerida: { prioridade: string; descricao: string } | null;
  /** Urgência calculada por regra determinística (prazo + triagem da IA), com os motivos. */
  atencao: { nivel: "URGENTE" | "ALTA" | "MEDIA" | "BAIXA"; diasParaVencer: number | null; motivos: string[] };
};
export type ProcessosAcompanhados = { itens: ProcessoAcompanhado[]; cota: Cota };

export type AnaliseLista = { itens: AnaliseView[]; pagina: number; limite: number };
export type AnaliseDetalhe = { analise: AnaliseView; trilha: { numero: number; acao: string; ator: string; de: string | null; para: string; em: string }[] };

export const STATUS_ANALISE: Record<AnaliseStatus, string> = {
  SOURCE_INCOMPLETE: "Fonte incompleta",
  REVIEW_REQUIRED: "Aguardando revisão humana",
  APPROVED: "Aprovada pelo advogado",
  REJECTED: "Rejeitada",
  PUBLISHED: "Publicada",
  SUPERSEDED: "Substituída",
};

/** Ações humanas permitidas em cada estado (espelha a máquina de estados `aiArtifact`; a API é quem garante). */
export const ACOES_POR_STATUS: Record<AnaliseStatus, ("aprovar" | "rejeitar" | "publicar")[]> = {
  SOURCE_INCOMPLETE: ["rejeitar"],
  REVIEW_REQUIRED: ["aprovar", "rejeitar"],
  APPROVED: ["publicar"],
  REJECTED: [],
  PUBLISHED: [],
  SUPERSEDED: [],
};

/** Mensagens das falhas da análise e das decisões. Nunca repetem o teor ou o número digitado. */
const MENSAGENS: Record<string, string> = {
  SEGREDO_DE_JUSTICA_BLOQUEADO: "Processo sob segredo de justiça: a análise com IA não é permitida e nada foi enviado ao provedor (RF09). Requer habilitação nos autos.",
  SIGILO_NAO_VERIFICADO:
    "O sigilo deste processo ainda não foi verificado no DataJud, então nada foi enviado à IA. Cadastre ou consulte o processo (aba Prazos → consulta automática) e tente de novo quando ele constar como público.",
  AI_ANALYSIS_DISABLED: "A análise com IA está desligada neste ambiente (AI_ANALYSIS_ENABLED).",
  REVIEW_ACTIONS_DISABLED: "As ações de revisão humana (aprovar, publicar, confirmar ou corrigir) estão desligadas neste ambiente.",
  ALREADY_DECIDED: "Esse prazo já foi decidido. Atualize a tela.",
  CALC_NOT_VALIDATED: "O cálculo do sistema não está validado para este prazo. Use “Corrigir data” para registrar o vencimento conferido, com justificativa.",
  DEADLINES_DISABLED: "O módulo de prazos está desligado neste ambiente.",
  MODEL_RATE_LIMITED: "O provedor de IA atingiu o limite de uso. Aguarde alguns minutos e tente de novo.",
  MODEL_TIMEOUT: "O provedor de IA demorou demais para responder. Tente de novo.",
  MODEL_UNAVAILABLE: "O provedor de IA está indisponível no momento.",
  MODEL_NOT_CONFIGURED: "O provedor de IA não está configurado neste ambiente ou recusou a chave de acesso. Avise o administrador.",
  MODEL_INVALID_OUTPUT: "A resposta da IA não passou na validação e foi descartada. Nada foi salvo.",
  MODEL_OUTPUT_TRUNCATED: "A resposta da IA passou do tamanho máximo configurado e foi descartada. Tente de novo com menos conteúdo ou peça ao administrador para ajustar GEMINI_MAX_OUTPUT_TOKENS.",
  CONTEXTO_EXCEDE_LIMITE: "O conteúdo informado passa do limite de tamanho da análise com IA. Reduza o teor ou as movimentações e tente de novo. Nada foi enviado ao provedor.",
  INVALID_TRANSITION: "Essa ação não é permitida no estado atual. Atualize a tela.",
  HUMAN_DECISION_NOT_RECORDED: "Essa ação exige decisão humana registrada.",
  UNAUTHENTICATED: "Sua sessão expirou. Entre novamente no Orion.",
  CSRF: "A sessão de segurança expirou. Recarregue a página e tente de novo.",
  API_UNREACHABLE: "A API do Orion está indisponível no momento.",
  NOT_FOUND: "Registro não encontrado. Ele pode ter sido alterado ou não pertencer ao seu escritório.",
  VALIDATION_ERROR: "Dados inválidos. Confira os campos e tente de novo.",
  IDEMPOTENCY_CONFLICT: "Pedido repetido com dados diferentes. Recarregue a página e tente de novo.",
  IDEMPOTENCY_IN_PROGRESS: "Esse pedido já está sendo processado. Aguarde um instante.",
  COTA_DIARIA_ESGOTADA: "A cota diária de análises com IA do escritório acabou. Ela renova à meia-noite. Análises já geradas continuam disponíveis.",
  LIMITE_DE_CONCORRENCIA: "Há outras análises com IA em andamento. Tente de novo em alguns segundos.",
  LIMITE_POR_MINUTO: "Limite de análises por minuto atingido (camada gratuita do Gemini). Aguarde um minuto e tente de novo.",
  PROCESSO_NAO_ACOMPANHADO: "Este processo não está entre os acompanhados pelo escritório."
};

export function mensagemDeErro(status: number, code: string, fallback?: string): string {
  if (MENSAGENS[code]) return MENSAGENS[code];
  if (fallback) return fallback;
  if (status === 403) return "Seu perfil não tem permissão para esta ação.";
  if (status === 409) return "A operação conflita com o estado atual. Atualize a tela e tente de novo.";
  return `Não foi possível concluir a operação (erro ${status || "de rede"}).`;
}
