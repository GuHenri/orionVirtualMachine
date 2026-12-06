import { z } from "zod";
import { DEADLINE_REVIEW_STATUSES, isValidCivilDate } from "@juridico-ia/domain";

const civil = z.string().trim().refine(isValidCivilDate, "Data inválida: use AAAA-MM-DD");
const civilOrInstant = z
  .string()
  .trim()
  .refine((v) => isValidCivilDate(v) || (/^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v))), "Use AAAA-MM-DD ou ISO 8601 com hora");
const justification = z.string().trim().min(10, "Justificativa deve ter ao menos 10 caracteres").max(2000);
const processNumber = z.string().trim().regex(/^\d{1,25}$/, "Número do processo: só dígitos (até 25)");

// ---------- vínculos (advogado monitorado e polo representado; D-021) ----------
const poleEnum = z.enum(["ATIVO", "PASSIVO", "TERCEIRO"]);
export const declareAdvocateSchema = z
  .object({ uf: z.string().trim().regex(/^[A-Za-z]{2}$/, "UF deve ter 2 letras"), numeroOab: z.string().trim().regex(/^\d{1,7}[A-Za-z]?$/, "OAB deve ter até 7 dígitos (sufixo de letra opcional)") })
  .strict();
export const deactivateAdvocateSchema = z.object({ motivo: z.enum(["SUBSTITUIDO", "CADASTRO_INCORRETO", "NAO_MONITORADO_MAIS"]) }).strict();
export const declareRepresentationSchema = z.object({ numeroProcesso: processNumber, advogadoId: z.string().uuid(), polo: poleEnum }).strict();
export const correctRepresentationSchema = z.object({ polo: poleEnum }).strict();
export const withdrawRepresentationSchema = z.object({ motivo: z.enum(["DECLARACAO_INCORRETA", "REPRESENTACAO_ENCERRADA"]) }).strict();
export const listRepresentationsSchema = z.object({ processo: processNumber.optional() }).strict();

/** Simulação: só datas e parâmetros. NUNCA recebe teor de publicação. */
export const simulateSchema = z
  .object({
    availabilityDate: civilOrInstant,
    quantity: z.number().int().min(1).max(365),
    unit: z.enum(["DIAS_UTEIS", "DIAS_CORRIDOS"]).default("DIAS_UTEIS"),
    channel: z.enum(["DIARIO_ELETRONICO", "DOMICILIO_JUDICIAL", "INTIMACAO_PESSOAL", "CITACAO", "OUTRO"]).default("DIARIO_ELETRONICO"),
    regime: z.enum(["CIVEL", "OUTRO"]).default("CIVEL"),
    exceptions: z.array(z.enum(["FAZENDA_PUBLICA", "DEFENSORIA_PUBLICA", "MINISTERIO_PUBLICO", "LITISCONSORTES", "PRAZO_EM_HORAS", "OUTRA"])).max(6).optional(),
    corridosLegalBasis: z.string().trim().min(5).max(300).optional(),
    publicationDate: civilOrInstant.optional(),
    acknowledgmentDate: civilOrInstant.optional(),
    suspendedByArt220: z.boolean().optional(),
  })
  .strict();
export type SimulateInput = z.infer<typeof simulateSchema>;

export const calendarQuerySchema = z.object({ ano: z.coerce.number().int().min(2000).max(2200) });

export const listQuerySchema = z.object({
  status: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined))
    .pipe(z.array(z.enum(DEADLINE_REVIEW_STATUSES)).max(6).optional()),
  candidato: z.enum(["POTENTIAL", "EXPLICIT_DURATION", "REQUIRES_REVIEW", "UNSUPPORTED_RULE"]).optional(),
  de: civil.optional(),
  ate: civil.optional(),
  processo: processNumber.optional(),
  revisao: z.enum(["true", "false"]).optional(),
  pagina: z.coerce.number().int().min(1).max(10_000).default(1),
  limite: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export const confirmSchema = z.object({ fundamento: justification.optional() }).strict();
export const correctSchema = z.object({ vencimento: civil, justificativa: justification }).strict();
export const dismissSchema = z.object({ justificativa: justification }).strict();
export const manualSchema = z
  .object({
    numeroProcesso: processNumber,
    vencimento: civil,
    justificativa: justification,
    publicacaoRef: z.string().trim().min(1).max(64).optional(),
    disponibilizacao: civil.optional(),
  })
  .strict();
