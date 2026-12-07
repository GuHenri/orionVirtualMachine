/**
 * Configuração de cadastro/login. Tudo desligado ou conservador por padrão; nenhum segredo é registrado.
 *  - AUTH_OAB_LOOKUP=off|djen  → fonte do nome de referência (DJEN só com autorização; padrão off = estado pendente)
 *  - AUTH_OAB_LOOKUP_TIMEOUT_MS → teto da consulta do nome no cadastro (padrão 8000, faixa 1000–30000): com a fonte fora do ar,
 *    quem se cadastra vê "indisponível" em segundos, sem herdar o timeout longo do laboratório (DJEN_TIMEOUT_MS)
 *  - MAIL_PROVIDER=dev|resend|webhook → e-mail (padrão: resend em produção, dev fora dela; RESEND_API_KEY e MAIL_FROM obrigatórios
 *    para o Resend; SITE_URL é a origem pública usada nos links, com WEB_ORIGIN como reserva)
 *  - AUTH_REVIEW_MIN_REVIEWERS → revisores distintos para aprovar uma titularidade (padrão 2)
 */
export type AuthRuntimeConfig = {
  bcryptCost: number;
  sessionTtlSeconds: number;
  emailTokenTtlMs: number;
  resetTokenTtlMs: number;
  draftTtlMs: number;
  webOrigin: string;
  siteUrl: string;
  trustForwardedFor: boolean;
  lookupMode: "off" | "djen";
  oabLookupTimeoutMs: number;
  reviewMinReviewers: number;
  mail: { provider: "dev" | "resend" | "webhook"; from: string; fromConfigured: boolean; resendApiKey: string | null; webhookUrl: string | null; webhookToken: string | null; devLog: boolean; production: boolean };
};

const int = (v: string | undefined, def: number, min: number, max: number): number => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

export function loadAuthConfig(source: NodeJS.ProcessEnv = process.env): AuthRuntimeConfig {
  const production = source.NODE_ENV === "production";
  const webOrigin = (source.WEB_ORIGIN ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
  const requested = source.MAIL_PROVIDER?.trim().toLowerCase();
  // Em producao o padrao e o Resend (o DevMailer e recusado); fora dela o padrao e o DevMailer, e MAIL_PROVIDER=resend permite testar de verdade.
  const provider: "dev" | "resend" | "webhook" = requested === "webhook" ? "webhook" : requested === "resend" || (production && requested !== "dev") ? "resend" : "dev";
  return {
    bcryptCost: int(source.AUTH_BCRYPT_COST, 12, 4, 14),
    sessionTtlSeconds: 8 * 60 * 60,
    emailTokenTtlMs: 24 * 60 * 60 * 1000,
    resetTokenTtlMs: 60 * 60 * 1000,
    draftTtlMs: 15 * 60 * 1000,
    webOrigin,
    siteUrl: (source.SITE_URL?.trim() || webOrigin).replace(/\/+$/, ""),
    trustForwardedFor: source.AUTH_TRUST_FORWARDED_FOR === "true",
    lookupMode: source.AUTH_OAB_LOOKUP === "djen" ? "djen" : "off",
    oabLookupTimeoutMs: int(source.AUTH_OAB_LOOKUP_TIMEOUT_MS, 8000, 1000, 30_000),
    reviewMinReviewers: int(source.AUTH_REVIEW_MIN_REVIEWERS, 2, 1, 3),
    mail: {
      provider,
      from: source.MAIL_FROM?.trim() || "nao-responda@orion.invalid",
      fromConfigured: Boolean(source.MAIL_FROM?.trim()),
      resendApiKey: source.RESEND_API_KEY?.trim() || null,
      webhookUrl: source.MAIL_WEBHOOK_URL?.trim() || null,
      webhookToken: source.MAIL_WEBHOOK_TOKEN?.trim() || null,
      devLog: source.AUTH_DEV_MAIL_LOG === "true" && !production,
      production,
    },
  };
}
