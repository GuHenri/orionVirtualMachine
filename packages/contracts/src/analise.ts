import { z } from "zod";

/**
 * Contratos da Análise Processual Assistida por IA (RF07, EAP 1.5.6/1.5.7, ADR 005/013).
 * Tudo aqui é dado puro: o modelo generativo NUNCA define o estado do artefato (`status` é do sistema) e nenhuma data
 * civil é calculada pelo modelo (a aritmética de prazos é exclusiva de `packages/domain/src/prazos`).
 */
export const ANALYSIS_SOURCES = ["djen", "datajud", "jurisprudencia"] as const;
export type AnalysisSource = (typeof ANALYSIS_SOURCES)[number];

export const ANALYSIS_CONFIDENTIALITY = ["PUBLIC", "RESTRICTED", "UNKNOWN"] as const;
export type AnalysisConfidentiality = (typeof ANALYSIS_CONFIDENTIALITY)[number];

export const SOURCE_COVERAGE_STATUSES = ["ok", "sem-dados", "parcial", "erro", "timeout"] as const;
export type SourceCoverageStatus = (typeof SOURCE_COVERAGE_STATUSES)[number];

/** Valores canônicos de `TriageStatus` (GLOSSARY.md, RF05). */
export const TRIAGE_STATUSES = ["NOVO", "EM_ANALISE", "PRAZO_CUMPRIDO", "CIENTE_SEM_MANIFESTACAO", "ARQUIVADO"] as const;
export type TriageStatusValue = (typeof TRIAGE_STATUSES)[number];

/** Prioridade sugerida (RF10 destaca tutelas de urgência/liminares). Sugestão: quem decide é o advogado. */
export const ANALYSIS_PRIORITIES = ["BAIXA", "MEDIA", "ALTA", "URGENTE"] as const;
export type AnalysisPriority = (typeof ANALYSIS_PRIORITIES)[number];

export const ANALYSIS_IMPACTS = ["BAIXO", "MEDIO", "ALTO", "NAO_AVALIADO"] as const;

export const COMMAND_TYPES = [
  "MANIFESTAR",
  "EMENDAR_INICIAL",
  "ESPECIFICAR_PROVAS",
  "RECOLHER_CUSTAS",
  "CUMPRIR_TUTELA",
  "CIENCIA_SEM_MANIFESTACAO",
  "OUTRO",
] as const;

/** Estados do candidato de prazo vindo da IA: sempre provisório; `CONFIRMED` não existe aqui (ADR 005). */
export const AI_DEADLINE_CANDIDATE_STATUSES = ["VERIFICATION_REQUIRED", "SUGGESTED"] as const;

const civilDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "data civil AAAA-MM-DD");
const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/, "sha256 hexadecimal");

/* ----------------------------- Insumo (entrada) ----------------------------- */

export const analysisPublicationSchema = z
  .object({
    publicationRef: z.string().trim().min(1).max(120),
    availabilityDate: civilDate,
    communicationType: z.string().trim().max(120).nullable().optional(),
    /** Teor: entrada NÃO CONFIÁVEL. Usado só em memória e para o hash; nunca persistido nem logado. */
    text: z.string().max(20_000).nullable(),
  })
  .strict();

export const analysisMovementSchema = z
  .object({
    refId: z.string().trim().min(1).max(120),
    date: civilDate,
    description: z.string().trim().max(500).nullable(),
  })
  .strict();

export const analysisDecisionSchema = z
  .object({
    refId: z.string().trim().min(1).max(120),
    date: civilDate,
    summary: z.string().trim().max(2_000).nullable(),
  })
  .strict();

export const analysisCoverageSchema = z
  .object({
    djen: z.enum(SOURCE_COVERAGE_STATUSES).optional(),
    datajud: z.enum(SOURCE_COVERAGE_STATUSES).optional(),
    jurisprudencia: z.enum(SOURCE_COVERAGE_STATUSES).optional(),
  })
  .strict();

/** Polo processual: mesmos valores do Vínculo de Representação (`ProcessRepresentation`, GLOSSARY.md). */
export const PROCESS_POLES = ["ATIVO", "PASSIVO", "TERCEIRO"] as const;
export type ProcessPole = (typeof PROCESS_POLES)[number];

const contextLabel = z.string().trim().min(1).max(200);

/** Metadados públicos do processo (classe, assuntos, órgão), como os do DataJud. Sem partes nem teor. */
export const analysisProcessContextSchema = z
  .object({
    classe: contextLabel.optional(),
    assuntos: z.array(contextLabel).max(10).optional(),
    orgaoJulgador: contextLabel.optional(),
  })
  .strict();

/** Situações do Prazo Processual já registrado no Orion (`process_deadlines.status`) que ainda valem como contexto. */
export const REGISTERED_DEADLINE_STATUSES = ["SUGGESTED", "PENDING_REVIEW", "CONFIRMED", "CORRECTED"] as const;

/**
 * Prazo já registrado no módulo de prazos (só metadados, sem teor). Entra como CONTEXTO para a IA não sugerir de novo o
 * que o escritório já controla; não é fonte citável e a data é sempre a do motor determinístico ou a adotada pelo advogado.
 */
export const registeredDeadlineSchema = z
  .object({
    actKind: z.string().trim().min(1).max(80).nullable(),
    status: z.enum(REGISTERED_DEADLINE_STATUSES),
    /** Vencimento adotado pelo advogado ou, sem decisão, o sugerido pelo motor. */
    dueDate: civilDate.nullable(),
    dueDateConfirmed: z.boolean(),
  })
  .strict();
export type RegisteredDeadline = z.infer<typeof registeredDeadlineSchema>;

export const analysisInputSchema = z
  .object({
    processNumber: z.string().regex(/^\d{1,25}$/, "número do processo: só dígitos"),
    confidentiality: z.enum(ANALYSIS_CONFIDENTIALITY),
    coverage: analysisCoverageSchema,
    publications: z.array(analysisPublicationSchema).max(20),
    movements: z.array(analysisMovementSchema).max(200),
    decisions: z.array(analysisDecisionSchema).max(20).default([]),
    /** Polo que o escritório representa, quando conhecido: orienta as sugestões, nunca confirma aplicabilidade. */
    representedPole: z.enum(PROCESS_POLES).optional(),
    processContext: analysisProcessContextSchema.optional(),
    registeredDeadlines: z.array(registeredDeadlineSchema).max(20).optional(),
  })
  .strict();
export type AnalysisInput = z.infer<typeof analysisInputSchema>;

/**
 * Pedido de análise a partir do que o Orion já tem (`modo: "ORION"`): o servidor monta o contexto com o snapshot do
 * DataJud, o Vínculo de Representação e os prazos registrados. O teor das publicações NÃO é guardado pelo Orion (ADR 013),
 * então pode vir opcionalmente no pedido. `novaAnalise` ignora o reaproveitamento de uma análise idêntica recente.
 */
export const automaticAnalysisRequestSchema = z
  .object({
    modo: z.literal("ORION"),
    processNumber: z.string().regex(/^\d{1,25}$/, "número do processo: só dígitos"),
    publications: z.array(analysisPublicationSchema).max(5).default([]),
    novaAnalise: z.boolean().default(false),
  })
  .strict();
export type AutomaticAnalysisRequest = z.infer<typeof automaticAnalysisRequestSchema>;

/** Como o contexto automático foi montado (só contagens e enums; nunca teor). */
export type AnalysisContextSelection = {
  datajud: "NONE" | "PARTIAL" | "CONCLUSIVE" | "NOT_FOUND";
  movimentacoes: { disponiveis: number; enviadas: number; meroExpediente: number; foraDoLimite: number };
  publicacoes: number;
  prazosRegistrados: number;
  polo: "DECLARADO" | "CONFLITANTE" | "NAO_DECLARADO";
  caracteres: number;
};

/* ------------------------------ Saída do modelo ------------------------------ */

export const analysisCitationSchema = z
  .object({
    source: z.enum(ANALYSIS_SOURCES),
    refId: z.string().trim().min(1).max(120),
    date: civilDate.optional(),
    sha256: sha256Hex.optional(),
  })
  .strict();
export type AnalysisCitation = z.infer<typeof analysisCitationSchema>;

const citations = (min: number) => z.array(analysisCitationSchema).min(min).max(10);

/**
 * Fase processual provável. Genérica de propósito: serve a qualquer classe e rito (cível, família, juizado, execução,
 * criminal etc.), não só ao procedimento comum cível. É SUGESTÃO da IA, sempre com justificativa.
 */
export const PROCESS_STAGES = ["INICIAL", "INSTRUCAO", "DECISAO", "RECURSAL", "CUMPRIMENTO_OU_EXECUCAO", "SUSPENSO", "ENCERRADO", "INDETERMINADA"] as const;
export type ProcessStage = (typeof PROCESS_STAGES)[number];

/** A quem a ordem se dirige, por POLO (nunca pelo nome da parte: minimização). */
export const ADDRESSEE_POLES = [...PROCESS_POLES, "TODAS_AS_PARTES", "JUIZO_OU_SERVENTIA", "INDETERMINADO"] as const;

export const RISK_LEVELS = ["BAIXO", "MEDIO", "ALTO"] as const;

/** Prazo mencionado no texto: só quantidade, unidade e tipo de dia. A DATA é do motor determinístico (ADR 005). */
export const aiDeadlineSchema = z
  .object({
    quantity: z.number().int().min(1).max(365),
    unit: z.enum(["DIAS", "HORAS", "MESES", "ANOS"]),
    dayKind: z.enum(["UTEIS", "CORRIDOS", "NAO_INFORMADO"]),
    status: z.enum(AI_DEADLINE_CANDIDATE_STATUSES),
  })
  .strict();
export type AiDeadline = z.infer<typeof aiDeadlineSchema>;

export const triageSuggestionSchema = z
  .object({
    status: z.enum(TRIAGE_STATUSES),
    priority: z.enum(ANALYSIS_PRIORITIES),
    impact: z.enum(ANALYSIS_IMPACTS),
    confidence: z.number().min(0).max(1),
    rationale: z.string().trim().min(1).max(500),
    citations: citations(1),
  })
  .strict();
export type TriageSuggestion = z.infer<typeof triageSuggestionSchema>;

/** Resumo Processual (`ProcessSummary`): o que está acontecendo no processo, só com base nas fontes fornecidas. */
export const processSummarySchema = z
  .object({
    /** Objeto do processo e contexto geral; sem evidência, dizer isso em vez de supor. */
    overview: z.string().trim().min(1).max(800),
    stage: z.object({ value: z.enum(PROCESS_STAGES), rationale: z.string().trim().min(1).max(300), citations: citations(0) }).strict(),
    currentSituation: z.string().trim().min(1).max(600),
    /** Acontecimentos relevantes (decisões, audiências, atos das partes), do mais antigo ao mais recente. */
    keyEvents: z.array(z.object({ date: civilDate.nullable(), description: z.string().trim().min(1).max(240), citations: citations(1) }).strict()).max(10),
    /** Fontes do `overview` e da `currentSituation`. */
    citations: citations(0),
  })
  .strict();
export type ProcessSummary = z.infer<typeof processSummarySchema>;

/** Obrigação imposta por ato judicial. A aplicabilidade ao escritório NUNCA é afirmada pela IA. */
export const obligationSchema = z
  .object({
    type: z.enum(COMMAND_TYPES),
    description: z.string().trim().min(1).max(300),
    addresseePole: z.enum(ADDRESSEE_POLES),
    applicability: z.literal("NOT_VERIFIED"),
    /** Prazo mencionado para ESTA obrigação (não se repete em outra lista). */
    deadline: aiDeadlineSchema.nullable(),
    citations: citations(1),
  })
  .strict();
export type Obligation = z.infer<typeof obligationSchema>;

const nextActionSchema = z
  .object({ priority: z.enum(ANALYSIS_PRIORITIES), description: z.string().trim().min(1).max(240), rationale: z.string().trim().min(1).max(300), citations: citations(1) })
  .strict();
const riskSchema = z.object({ level: z.enum(RISK_LEVELS), description: z.string().trim().min(1).max(240), citations: citations(1) }).strict();

/** Sugestões Assistidas (`AssistedSuggestion`): o que o advogado pode fazer, priorizado e com evidência. */
export const assistedSuggestionsSchema = z
  .object({
    nextActions: z.array(nextActionSchema).max(8),
    obligations: z.array(obligationSchema).max(10),
    risks: z.array(riskSchema).max(6),
    triage: triageSuggestionSchema,
  })
  .strict();
export type AssistedSuggestions = z.infer<typeof assistedSuggestionsSchema>;

const notes = z.array(z.string().trim().min(1).max(200)).max(20);
/** Motivos de revisão vindos do MODELO: só códigos (ex.: `PRAZO_AMBIGUO`), nunca texto livre (não viram canal de cópia do teor). */
const reviewCodes = z.array(z.string().regex(/^[A-Z][A-Z0-9_]{2,63}$/)).max(20);

/**
 * O que o modelo pode devolver: UMA resposta com duas seções independentes. `.strict()`: qualquer campo extra
 * (ex.: `status: "PUBLISHED"`) invalida a resposta. `warnings` são as limitações das fontes e da análise.
 */
export const modelAnalysisOutputSchema = z
  .object({
    processSummary: processSummarySchema,
    assistedSuggestions: assistedSuggestionsSchema,
    warnings: notes,
    reviewReasons: reviewCodes,
  })
  .strict();
export type ModelAnalysisOutput = z.infer<typeof modelAnalysisOutputSchema>;

/* --------------------------- Resultado do sistema --------------------------- */

export const ANALYSIS_RESULT_STATUSES = ["DRAFT", "SOURCE_INCOMPLETE", "REVIEW_REQUIRED"] as const;
export const ANALYSIS_RESULT_FORMAT = "decision-support-v1" as const;

/** Situação de cada seção após a validação: uma seção reprovada não derruba a outra. */
export const sectionCheckSchema = z.object({ status: z.enum(["OK", "INCOMPLETE"]), issues: notes }).strict();
export type SectionCheck = z.infer<typeof sectionCheckSchema>;

export const analysisResultSchema = z
  .object({
    format: z.literal(ANALYSIS_RESULT_FORMAT),
    status: z.enum(ANALYSIS_RESULT_STATUSES),
    /** Polo informado no insumo (o insumo não é persistido; este é o contexto mínimo para ler as sugestões). */
    representedPole: z.enum(PROCESS_POLES).nullable(),
    /** `null` quando a seção não passou na validação (ver `sections`). */
    processSummary: processSummarySchema.nullable(),
    assistedSuggestions: assistedSuggestionsSchema.nullable(),
    sections: z.object({ processSummary: sectionCheckSchema, assistedSuggestions: sectionCheckSchema }).strict(),
    warnings: notes,
    reviewReasons: notes,
  })
  .strict();
export type AnalysisResult = z.infer<typeof analysisResultSchema>;

/* ------------------- Formato anterior (só leitura de análises antigas) ------------------- */

export const analysisCommandSchema = z
  .object({
    type: z.enum(COMMAND_TYPES),
    description: z.string().trim().min(1).max(400),
    addressee: z.string().trim().max(120).nullable(),
    applicability: z.literal("NOT_VERIFIED"),
    citations: citations(1),
  })
  .strict();
export type AnalysisCommand = z.infer<typeof analysisCommandSchema>;

export const aiDeadlineCandidateSchema = aiDeadlineSchema.extend({ context: z.string().trim().min(1).max(300), citations: citations(1) }).strict();
export type AiDeadlineCandidate = z.infer<typeof aiDeadlineCandidateSchema>;

/** Resultado gravado pelos prompts `analise-processual-v1..v3` (sem `format`). Não é mais produzido. */
export const legacyAnalysisResultSchema = z
  .object({
    status: z.enum(ANALYSIS_RESULT_STATUSES),
    summary: z.string().trim().max(1_500),
    commands: z.array(analysisCommandSchema).max(20),
    deadlineCandidates: z.array(aiDeadlineCandidateSchema).max(10),
    triageSuggestion: triageSuggestionSchema.nullable(),
    citations: z.array(analysisCitationSchema).max(50),
    warnings: notes,
    reviewReasons: notes,
  })
  .strict();
export type LegacyAnalysisResult = z.infer<typeof legacyAnalysisResultSchema>;

/** Qualquer resultado gravado em `process_analyses.result`. */
export type StoredAnalysisResult = AnalysisResult | LegacyAnalysisResult;

export function isLegacyAnalysisResult(r: StoredAnalysisResult): r is LegacyAnalysisResult {
  return !("format" in r);
}
