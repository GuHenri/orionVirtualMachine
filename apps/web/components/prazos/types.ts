/** Espelho do contrato de /v1/prazos (apps/api/src/modules/deadlines). Tudo aqui é SUGESTÃO para conferência. */
export type DeadlineStatus = "SUGGESTED" | "PENDING_REVIEW" | "CONFIRMED" | "CORRECTED" | "DISMISSED" | "CANCELLED";
export type ValidationStatus = "SUGGESTED" | "REQUIRES_REVIEW" | "UNSUPPORTED_RULE" | "CALENDAR_GAP";
export type AlertLevel = "VENCIDO" | "VENCE_HOJE" | "ATE_48H" | "ATE_3_DIAS" | "NORMAL" | "INATIVO";
export type Natureza = "SUGGESTION_NOT_REVIEWED" | "LAWYER_CONFIRMED_SYSTEM_CALCULATION" | "LAWYER_MANUAL_ENTRY" | "NONE";

export type RecipientClass = "CONFIRMED" | "PROBABLE" | "UNIDENTIFIED" | "THIRD_PARTY" | "CONFLICTING";

export type AvisoInformativo = {
  ruleId: string;
  title: string;
  informative: true;
  conditioned: true;
  quantity: number | null;
  missingFacts: string[];
  note: string;
  potentialWindow?: { informative: true; dueDate: string | null; validationStatus: string };
};

/** Evidências guardadas sobre o destinatário: só enums e booleanos (nunca nomes, OAB ou teor). */
export type EvidenciasDestinatario = {
  identityMatched: boolean | null;
  polePublicationDetermined: boolean;
  recipientPoleCount: number;
  declarationPresent: boolean;
  declarationConsistent: boolean | null;
  textAddressee: string;
  recipientPoles?: string[];
  reasons?: string[];
};

export type PrazoView = {
  id: string;
  publicacaoRef: string;
  /** A API de prazos não devolve o número CNJ completo: só a máscara (minimização). */
  processo: { mascara: string };
  regra: string;
  origem: "EXTRACTED" | "HUMAN_MANUAL";
  status: DeadlineStatus;
  disponibilizacao: string | null;
  motivosDeRevisao: string[];
  /** `validacao` é null sem cálculo do sistema (registro manual, POTENTIAL, regra não suportada). */
  calculo: { validacao: ValidationStatus | null; vencimentoSugerido: string | null; versaoCalculo: string; versaoCalendario: string; definitivo: false };
  decisao: { vencimento: string | null; origemDoVencimento: string | null; decididoEm: string; fundamento: string | null } | null;
  natureza: Natureza;
  tipoDeAto: string | null;
  /** CONFIRMED = apenas evidências consistentes de destinatário; não comprova habilitação nem confirma o prazo. */
  destinatario: { classe: RecipientClass | null; aviso: string };
  possuiAvisoInformativo: boolean;
  exigeRevisao: boolean;
  motivoDaRevisao: string | null;
  alerta: { level: AlertLevel; daysUntilDue: number | null; flags: string[] };
};

export type PrazosList = { itens: PrazoView[]; pagina: number; limite: number };
export type AlertasResponse = { geradoEm: string; versaoCalendario: string; itens: PrazoView[] };

export type CalendarEvent = { id: string; dateStart: string; dateEnd: string; kind: string; label: string; countingEffect: string; expirationEffect: string; legalBasis: string; sourceUrl: string };
export type CalendarioResponse = { tribunal: string; version: string; ano: number; coberto: boolean; provisorio?: boolean; years: { year: number; caveats: string[]; unverifiedEventCount: number }[]; eventos: CalendarEvent[] };

export type LegalBasisRef = { norm: string; article: string; url: string; note: string };
export type SimulacaoResultado = {
  isFinal: false;
  validationStatus: ValidationStatus;
  calcVersion: string;
  calendarVersion: string;
  availabilityDate: string | null;
  publicationDate: string | null;
  deadlineStartDate: string | null;
  quantity: number;
  unit: string;
  countedDays: { n: number; date: string }[];
  excludedDays: { date: string; reasons: string[] }[];
  suggestedDueDate: string | null;
  protractedFrom: string | null;
  alternatives: { scenario: string; dueDate: string; deadlineStartDate: string }[];
  reasons: string[];
  warnings: string[];
  legalBasis: LegalBasisRef[];
  gap: { date: string; year: number } | null;
};
export type SimulacaoResponse = { simulacao: true; resultado: SimulacaoResultado };

export const STATUS_LABEL: Record<DeadlineStatus, string> = {
  SUGGESTED: "Sugerido",
  PENDING_REVIEW: "Aguardando revisão",
  CONFIRMED: "Confirmado pelo advogado",
  CORRECTED: "Corrigido pelo advogado",
  DISMISSED: "Descartado",
  CANCELLED: "Cancelado",
};

export const VALIDATION_LABEL: Record<ValidationStatus, string> = {
  SUGGESTED: "Cálculo sem pendência",
  REQUIRES_REVIEW: "Exige revisão (dúvida no calendário)",
  UNSUPPORTED_RULE: "Regra fora do escopo",
  CALENDAR_GAP: "Calendário sem cobertura",
};

export const ALERT_LABEL: Record<AlertLevel, string> = {
  VENCIDO: "Vencido",
  VENCE_HOJE: "Vence hoje",
  ATE_48H: "Até 48 h",
  ATE_3_DIAS: "Até 3 dias",
  NORMAL: "Normal",
  INATIVO: "Inativo",
};

export const RECIPIENT_LABEL: Record<RecipientClass, string> = {
  CONFIRMED: "Evidências consistentes de destinatário",
  PROBABLE: "Destinatário provável (conferir)",
  UNIDENTIFIED: "Destinatário não identificado",
  THIRD_PARTY: "Prazo possivelmente de outro polo ou terceiro",
  CONFLICTING: "Dados conflitantes",
};

export const NATUREZA_LABEL: Record<Natureza, string> = {
  SUGGESTION_NOT_REVIEWED: "Sugestão não revisada",
  LAWYER_CONFIRMED_SYSTEM_CALCULATION: "Cálculo confirmado pelo advogado",
  LAWYER_MANUAL_ENTRY: "Data registrada pelo advogado",
  NONE: "Sem vencimento",
};
