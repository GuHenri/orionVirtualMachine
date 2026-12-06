import { structuredLog } from "@juridico-ia/observability";
import type { AuthRuntimeConfig } from "./auth.config";
import { renderMail, type MailKind, type MailMessage } from "./mail-templates";

export { renderMail };
export type { MailKind, MailMessage };

/**
 * Envio de e-mail por porta. Adaptadores: DevMailer (caixa em memoria; desenvolvimento e testes), ResendMailer (API oficial do
 * Resend; producao) e WebhookMailer (POST JSON generico). Tokens so viajam no link do e-mail; nunca em log. Erros de envio
 * registram apenas o tipo da mensagem e o codigo HTTP: nunca destinatario, link, corpo da resposta ou credencial.
 */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export class DevMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  constructor(private readonly devLog = false) {}
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    // Somente em desenvolvimento e com AUTH_DEV_MAIL_LOG=true: o link é impresso para uso local (dados sintéticos).
    if (this.devLog) console.log(`[dev-mail] ${message.kind} -> ${message.to} ${message.link ?? ""}`);
  }
}

export class WebhookMailer implements Mailer {
  constructor(private readonly url: string, private readonly token: string | null, private readonly from: string, private readonly fetchImpl: typeof fetch = fetch) {}
  async send(message: MailMessage): Promise<void> {
    const { subject, text } = renderMail(message);
    const res = await this.fetchImpl(this.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
      body: JSON.stringify({ from: this.from, to: message.to, subject, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`MAIL_PROVIDER_HTTP_${res.status}`);
  }
}

export const RESEND_ENDPOINT = "https://api.resend.com/emails";

/** Resend (API oficial REST, sem SDK: nenhuma dependencia nova). O erro lancado carrega so o codigo HTTP/rede. */
export class ResendMailer implements Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly siteUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly retryDelayMs = 400,
  ) {}

  async send(message: MailMessage): Promise<void> {
    const { subject, text, html } = renderMail(message, this.siteUrl);
    const body = JSON.stringify({ from: this.from, to: [message.to], subject, html, text });
    let lastStatus = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await this.fetchImpl(RESEND_ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
          body,
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) return;
        lastStatus = res.status;
        // 429 e 5xx sao transitorios (uma nova tentativa); demais 4xx (chave, dominio, destinatario) nao melhoram ao repetir.
        if (res.status !== 429 && res.status < 500) break;
      } catch {
        lastStatus = 0; // rede/timeout: a mensagem original pode conter a URL; descartada de proposito
      }
      if (attempt === 0) await new Promise((r) => setTimeout(r, this.retryDelayMs));
    }
    throw new Error(lastStatus ? `MAIL_PROVIDER_HTTP_${lastStatus}` : "MAIL_PROVIDER_NETWORK");
  }
}

/** Sem provedor utilizável (ex.: produção sem MAIL_PROVIDER): falha fechada, sem registrar destinatário nem link. */
export class UnavailableMailer implements Mailer {
  async send(): Promise<void> {
    throw new Error("MAIL_PROVIDER_UNAVAILABLE");
  }
}

export function createMailer(cfg: AuthRuntimeConfig["mail"], siteUrl = ""): Mailer {
  if (cfg.provider === "resend") {
    if (!cfg.resendApiKey) {
      structuredLog("warn", "auth.mail.config", { code: "RESEND_API_KEY_ABSENT" });
      return new UnavailableMailer();
    }
    if (!cfg.fromConfigured) {
      structuredLog("warn", "auth.mail.config", { code: "MAIL_FROM_ABSENT" });
      return new UnavailableMailer();
    }
    return new ResendMailer(cfg.resendApiKey, cfg.from, siteUrl);
  }
  if (cfg.provider === "webhook") {
    if (!cfg.webhookUrl) {
      structuredLog("warn", "auth.mail.config", { code: "MAIL_WEBHOOK_URL_ABSENT" });
      return new UnavailableMailer();
    }
    return new WebhookMailer(cfg.webhookUrl, cfg.webhookToken, cfg.from);
  }
  if (cfg.production) {
    structuredLog("warn", "auth.mail.config", { code: "DEV_MAILER_REFUSED_IN_PRODUCTION" });
    return new UnavailableMailer();
  }
  return new DevMailer(cfg.devLog);
}
