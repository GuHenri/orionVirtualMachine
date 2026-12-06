import { z } from "zod";
import { PROFILE_CAPABILITIES, type Capability } from "./catalog";

/**
 * Cadastro, login e verificação da OAB. Perfis de onboarding NÃO fazem parte de ACCESS_PROFILES (o catálogo e a matriz
 * documentada continuam idênticos): `onboarding_pending` não tem nenhuma capability; `declared_lawyer` (OAB AUTODECLARADA, e-mail
 * confirmado, sem verificação) tem só leitura e simulação, nunca confirmação de prazo nem representação; `solo_lawyer` só é
 * atribuído, no espaço individual, pela aprovação auditada de uma verificação independente (D-034, D-035).
 */
export const ONBOARDING_PROFILE_CODE = "onboarding_pending";
export const SOLO_LAWYER_PROFILE_CODE = "solo_lawyer";
export const SOLO_LAWYER_CAPABILITIES: readonly Capability[] = [...PROFILE_CAPABILITIES.lawyer, "representation:manage"];

export const DECLARED_LAWYER_PROFILE_CODE = "declared_lawyer";
/** Só ver (cliente, prazos e sugestões) e simular. Mantido em sincronia com `app_private.authx_declared_caps()` (teste de paridade). */
export const DECLARED_LAWYER_CAPABILITIES: readonly Capability[] = ["client:read", "deadline:create"];
/** O que uma OAB autodeclarada NUNCA recebe: exige representação comprovada, administração ou decisão jurídica. */
export const RESTRICTED_FOR_DECLARED: readonly Capability[] = [
  "deadline:confirm",
  "representation:manage",
  "admin:manage",
  "audit:read",
  "client:write",
  "matter:create",
  "matter:manage",
  "conflict:request",
  "conflict:review",
  "conflict:waive",
  "document:upload",
  "document:review",
  "document:approve",
  "document:file",
  "billing:read",
  "billing:adjust",
  "ai:generate",
  "ai:review",
  "ai:approve",
];

/**
 * EMAIL_UNVERIFIED: e-mail por confirmar (sem capabilities). ACTIVE: nome da OAB confirmado no cadastro + e-mail confirmado (perfil
 * completo, D-040), identidade VERIFICADA ou conta antiga. ACTIVE_DECLARED: perfil restrito, só quando a inscrição já foi verificada
 * para outra identidade. IDENTITY_REJECTED: declaração rejeitada/revogada.
 */
export const ONBOARDING_STATES = ["ACTIVE", "ACTIVE_DECLARED", "EMAIL_UNVERIFIED", "IDENTITY_REJECTED"] as const;
export const IDENTITY_LEVELS = ["AUTODECLARADA", "VERIFICADA"] as const;
export type IdentityLevel = (typeof IDENTITY_LEVELS)[number];
export const DECLARED_RESTRICTIONS = [
  "Confirmar, corrigir ou descartar prazos depende de identidade profissional verificada.",
  "Gerir vínculos de polo e representação depende de identidade profissional verificada.",
  "Administração do escritório e laboratório de consultas dependem de identidade profissional verificada.",
] as const;
export type OnboardingState = (typeof ONBOARDING_STATES)[number];

export const CLAIM_STATUSES = ["PENDING_IDENTITY_VERIFICATION", "VERIFIED", "REJECTED", "REVOKED"] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const DECLARATION_VERSION = "2026-11-v1";
export const DECLARATION_TEXT = "Declaro que sou o titular da inscrição OAB apresentada acima.";
export const DISCOVERY_NOTICE =
  "Após concluir seu cadastro, o Orion Jurídico buscará automaticamente publicações e informações processuais públicas associadas à sua OAB para identificar processos e facilitar seu acompanhamento.";
export const NAME_SOURCE_NOTICE =
  "Nome associado a esta OAB em publicações do DJEN (referência provisória). Não é a validação oficial da inscrição.";
export const DECLARED_NOTICE =
  "Esta inscrição OAB já está vinculada a outra conta, por isso a sua fica com permissões restritas até a revisão. Você pode acompanhar publicações e processos públicos encontrados, mas confirmar prazos e gerir representação dependem da revisão.";

export const OAB_UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"] as const;

const email = z.string().trim().toLowerCase().email().max(254);
export const passwordPolicy = z.string().min(10, "A senha deve ter ao menos 10 caracteres").max(128, "A senha deve ter no máximo 128 caracteres");
const opaqueToken = z.string().min(20).max(200).regex(/^[A-Za-z0-9_-]+$/);

export const registerStartSchema = z
  .object({
    email,
    numeroOab: z.string().trim().regex(/^\d{1,7}[A-Za-z]?$/, "OAB deve ter até 7 dígitos (sufixo de letra opcional)"),
    uf: z.string().trim().toUpperCase().refine((v) => (OAB_UFS as readonly string[]).includes(v), "UF inválida"),
    password: passwordPolicy,
  })
  .strict()
  .refine((v) => v.password.toLowerCase() !== v.email, { path: ["password"], message: "A senha não pode ser igual ao e-mail" });
export type RegisterStart = z.infer<typeof registerStartSchema>;

export const registerConfirmSchema = z.object({ declaracao: z.literal(true), versaoTexto: z.literal(DECLARATION_VERSION) }).strict();
export const globalLoginSchema = z.object({ email, password: z.string().min(1).max(128) }).strict();
export const emailOnlySchema = z.object({ email }).strict();
export const tokenOnlySchema = z.object({ token: opaqueToken }).strict();
export const resetPasswordSchema = z.object({ token: opaqueToken, password: passwordPolicy }).strict();
export const selectWorkspaceSchema = z.object({ workspaceId: z.string().uuid() }).strict();

export const reviewerEvidenceSchema = z
  .object({
    tipo: z.literal("REVIEWER_OFFICIAL_CONSULT"),
    consultadoEm: z.string().datetime(),
    nomeNoRegistro: z.string().trim().min(3).max(200),
    situacao: z.enum(["REGULAR", "IRREGULAR", "OUTRA"]),
    hashRegistro: z.string().regex(/^[0-9a-f]{64}$/, "SHA-256 hexadecimal do registro consultado"),
  })
  .strict();
export const reviewerDecisionSchema = z
  .object({
    decisao: z.enum(["APROVAR", "REJEITAR"]),
    justificativa: z.string().trim().min(20).max(1000),
    divergenciaNome: z.string().trim().min(20).max(500).optional(),
  })
  .strict();
export type ReviewerEvidenceInput = z.infer<typeof reviewerEvidenceSchema>;
export type ReviewerDecisionInput = z.infer<typeof reviewerDecisionSchema>;
