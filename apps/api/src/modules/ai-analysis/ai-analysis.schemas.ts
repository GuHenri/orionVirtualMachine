import { z } from "zod";
import { analysisInputSchema, automaticAnalysisRequestSchema } from "@juridico-ia/contracts";

/** Corpo do POST manual: o insumo (com teor, só em memória). `novaAnalise` ignora o reaproveitamento. O tenant NUNCA vem do corpo. */
export const generateSchema = analysisInputSchema.extend({ novaAnalise: z.boolean().optional() }).strict();

/** Corpo do POST automático (`modo: "ORION"`): o servidor monta o contexto com o que o Orion já tem. */
export const automaticGenerateSchema = automaticAnalysisRequestSchema;

const justification = z.string().trim().min(10, "Justificativa deve ter ao menos 10 caracteres").max(2000);

export const rejectSchema = z.object({ justificativa: justification }).strict();
export const approveSchema = z.object({ justificativa: justification.optional() }).strict();
export const publishSchema = z.object({ justificativa: justification.optional() }).strict();

export const listQuerySchema = z.object({
  processo: z.string().trim().regex(/^\d{1,25}$/, "Número do processo: só dígitos (até 25)").optional(),
  status: z.enum(["SOURCE_INCOMPLETE", "REVIEW_REQUIRED", "APPROVED", "REJECTED", "PUBLISHED", "SUPERSEDED"]).optional(),
  pagina: z.coerce.number().int().min(1).max(10_000).default(1),
  limite: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListQuery = z.infer<typeof listQuerySchema>;
