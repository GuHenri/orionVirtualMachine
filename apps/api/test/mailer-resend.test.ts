import { afterEach, describe, expect, it, vi } from "vitest";
import { loadAuthConfig } from "../src/modules/platform/auth/auth.config";
import { createMailer, DevMailer, RESEND_ENDPOINT, ResendMailer, UnavailableMailer, WebhookMailer } from "../src/modules/platform/auth/mailer";
import { renderMail } from "../src/modules/platform/auth/mail-templates";

/* SECRET_SCAN_ALLOW_SYNTHETIC_BEGIN */
// 100% sintetico: nenhuma chamada de rede; `fetch` simulado, chave e token ficticios.
const KEY = "re_FAKE_synthetic_key_for_tests";
const FROM = "Orion Juridico <nao-responda@exemplo.test>";
const SITE = "https://app.exemplo.test";
const TOKEN = "tok_SYNTHETIC_abc123";
const LINK = `${SITE}/confirmar-email?token=${TOKEN}`;
const msg = { to: "pessoa@exemplo.test", kind: "EMAIL_VERIFICATION" as const, link: LINK };

const ok = () => new Response(JSON.stringify({ id: "x" }), { status: 200 });
const status = (n: number) => new Response(`corpo com ${KEY} e ${LINK}`, { status: n });

afterEach(() => vi.restoreAllMocks());

describe("ResendMailer: API oficial do Resend", () => {
  it("envia POST autenticado em /emails com from, to, subject, html e text", async () => {
    const f = vi.fn().mockResolvedValue(ok());
    await new ResendMailer(KEY, FROM, SITE, f as never, 0).send(msg);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(RESEND_ENDPOINT);
    expect(RESEND_ENDPOINT).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(init.body);
    expect(body.from).toBe(FROM);
    expect(body.to).toEqual(["pessoa@exemplo.test"]);
    expect(body.subject).toContain("Confirme seu e-mail");
    expect(body.html).toContain(LINK);
    expect(body.text).toContain(LINK);
  });

  it("repete uma vez em 429/5xx e para; nao repete em 4xx permanente", async () => {
    const transient = vi.fn().mockResolvedValueOnce(status(503)).mockResolvedValueOnce(ok());
    await new ResendMailer(KEY, FROM, SITE, transient as never, 0).send(msg);
    expect(transient).toHaveBeenCalledTimes(2);

    const always = vi.fn().mockResolvedValue(status(500));
    await expect(new ResendMailer(KEY, FROM, SITE, always as never, 0).send(msg)).rejects.toThrow("MAIL_PROVIDER_HTTP_500");
    expect(always).toHaveBeenCalledTimes(2);

    const denied = vi.fn().mockResolvedValue(status(403));
    await expect(new ResendMailer(KEY, FROM, SITE, denied as never, 0).send(msg)).rejects.toThrow("MAIL_PROVIDER_HTTP_403");
    expect(denied).toHaveBeenCalledTimes(1);
  });

  it("o erro lancado nunca carrega chave, link, token, destinatario nem corpo da resposta", async () => {
    for (const f of [vi.fn().mockResolvedValue(status(422)), vi.fn().mockRejectedValue(new Error(`falha ${KEY} ${LINK} ${msg.to}`))]) {
      const err = await new ResendMailer(KEY, FROM, SITE, f as never, 0).send(msg).catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      for (const secret of [KEY, TOKEN, "pessoa@exemplo.test", "confirmar-email"]) expect((err as Error).message).not.toContain(secret);
    }
  });
});

describe("templates", () => {
  it.each(["EMAIL_VERIFICATION", "PASSWORD_RESET", "SIGNUP_ATTEMPT_EXISTING"] as const)("%s: HTML e texto completos, com a identidade do Orion", (kind) => {
    const r = renderMail({ to: "a@exemplo.test", kind, link: LINK }, SITE);
    expect(r.html).toMatch(/^<!doctype html>/);
    expect(r.html).toContain("#25345A");
    expect(r.html).toContain("Orion Jurídico");
    expect(r.text).toContain("Orion Jurídico");
    expect(r.subject).toContain("Orion Jurídico");
    if (kind !== "SIGNUP_ATTEMPT_EXISTING") {
      expect(r.html).toContain(`href="${LINK}"`);
      expect(r.text).toContain(LINK);
    } else {
      expect(r.html).not.toContain(TOKEN);
    }
  });

  it("recuperacao de senha informa a validade de 1 hora e o cadastro a de 24 horas", () => {
    expect(renderMail({ to: "a@exemplo.test", kind: "PASSWORD_RESET", link: LINK }).text).toContain("1 hora");
    expect(renderMail({ to: "a@exemplo.test", kind: "EMAIL_VERIFICATION", link: LINK }).text).toContain("24 horas");
  });

  it("escapa qualquer valor dinamico no HTML (sem injecao)", () => {
    const evil = `${SITE}/x?token="><script>alert(1)</script>`;
    const r = renderMail({ to: "a@exemplo.test", kind: "PASSWORD_RESET", link: evil }, SITE);
    expect(r.html).not.toContain("<script>");
    expect(r.html).toContain("&lt;script&gt;");
  });
});

describe("selecao do adaptador por ambiente", () => {
  it("producao usa o Resend por padrao e recusa o DevMailer", () => {
    const base = { NODE_ENV: "production", RESEND_API_KEY: KEY, MAIL_FROM: FROM, SITE_URL: SITE } as NodeJS.ProcessEnv;
    expect(createMailer(loadAuthConfig(base).mail, SITE)).toBeInstanceOf(ResendMailer);
    expect(createMailer(loadAuthConfig({ ...base, MAIL_PROVIDER: "dev" }).mail, SITE)).toBeInstanceOf(UnavailableMailer);
  });

  it("falha fechada sem chave ou sem remetente", () => {
    expect(createMailer(loadAuthConfig({ NODE_ENV: "production", MAIL_FROM: FROM } as NodeJS.ProcessEnv).mail, SITE)).toBeInstanceOf(UnavailableMailer);
    expect(createMailer(loadAuthConfig({ NODE_ENV: "production", RESEND_API_KEY: KEY } as NodeJS.ProcessEnv).mail, SITE)).toBeInstanceOf(UnavailableMailer);
  });

  it("desenvolvimento e testes continuam com o DevMailer (sem chave nem rede); resend e webhook so por escolha explicita", () => {
    expect(createMailer(loadAuthConfig({} as NodeJS.ProcessEnv).mail)).toBeInstanceOf(DevMailer);
    expect(createMailer(loadAuthConfig({ NODE_ENV: "test", RESEND_API_KEY: KEY } as NodeJS.ProcessEnv).mail)).toBeInstanceOf(DevMailer);
    expect(createMailer(loadAuthConfig({ MAIL_PROVIDER: "resend", RESEND_API_KEY: KEY, MAIL_FROM: FROM } as NodeJS.ProcessEnv).mail, SITE)).toBeInstanceOf(ResendMailer);
    expect(createMailer(loadAuthConfig({ MAIL_PROVIDER: "webhook", MAIL_WEBHOOK_URL: "https://hook.exemplo.test" } as NodeJS.ProcessEnv).mail)).toBeInstanceOf(WebhookMailer);
  });

  it("os links usam SITE_URL e, na falta dele, WEB_ORIGIN (sem barra final)", () => {
    expect(loadAuthConfig({ SITE_URL: `${SITE}/`, WEB_ORIGIN: "http://x.test" } as NodeJS.ProcessEnv).siteUrl).toBe(SITE);
    expect(loadAuthConfig({ WEB_ORIGIN: "http://127.0.0.1:3000/" } as NodeJS.ProcessEnv).siteUrl).toBe("http://127.0.0.1:3000");
  });

  it("a configuracao nao expoe a chave no log de aviso de producao sem remetente", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const wr = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    createMailer(loadAuthConfig({ NODE_ENV: "production", RESEND_API_KEY: KEY } as NodeJS.ProcessEnv).mail, SITE);
    const out = [...spy.mock.calls, ...err.mock.calls, ...wr.mock.calls].flat().join(" ");
    expect(out).not.toContain(KEY);
  });
});
/* SECRET_SCAN_ALLOW_SYNTHETIC_END */
