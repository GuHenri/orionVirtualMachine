/**
 * Templates dos e-mails de autenticacao (HTML + texto). Identidade visual do Orion Juridico (paleta "navy" de
 * packages/design-system). HTML de e-mail exige estilos inline e tabelas; nenhuma imagem externa e usada (o logotipo e
 * tipografico), para nao depender de hospedagem nem rastrear a abertura. Todo valor dinamico e escapado.
 */
export type MailKind = "EMAIL_VERIFICATION" | "PASSWORD_RESET" | "SIGNUP_ATTEMPT_EXISTING";
export type MailMessage = { to: string; kind: MailKind; link?: string };
export type RenderedMail = { subject: string; text: string; html: string };

const C = { bg: "#FAF8F5", surface: "#FFFFFF", soft: "#F1EEE9", ink: "#1B2236", mut: "#6A7183", pri: "#25345A", acc: "#3F5FC4", tint: "#E9EEFB" };
const FONT = "'Plus Jakarta Sans','Inter',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function escapeHtml(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

type Copy = { subject: string; preheader: string; title: string; intro: string; cta?: { label: string; note: string }; ignore: string };

const COPY: Record<MailKind, Copy> = {
  EMAIL_VERIFICATION: {
    subject: "Confirme seu e-mail — Orion Jurídico",
    preheader: "Confirme seu e-mail para continuar o cadastro.",
    title: "Confirme seu e-mail",
    intro: "Recebemos um pedido de cadastro no Orion Jurídico com este e-mail. Confirme que ele é seu para continuar.",
    cta: { label: "Confirmar e-mail", note: "O link vale por 24 horas e só pode ser usado uma vez." },
    ignore: "Se você não fez este cadastro, ignore esta mensagem: nada será alterado.",
  },
  PASSWORD_RESET: {
    subject: "Redefinição de senha — Orion Jurídico",
    preheader: "Crie uma nova senha para a sua conta.",
    title: "Redefina sua senha",
    intro: "Recebemos um pedido para redefinir a senha da sua conta no Orion Jurídico. Use o botão abaixo para criar uma nova senha.",
    cta: { label: "Criar nova senha", note: "O link vale por 1 hora e só pode ser usado uma vez. Ao redefinir, as sessões abertas são encerradas." },
    ignore: "Se você não pediu a redefinição, ignore esta mensagem: sua senha continua a mesma.",
  },
  SIGNUP_ATTEMPT_EXISTING: {
    subject: "Tentativa de cadastro — Orion Jurídico",
    preheader: "Alguém tentou criar uma conta com este e-mail.",
    title: "Este e-mail já tem cadastro",
    intro: "Alguém tentou criar uma conta no Orion Jurídico com este e-mail, que já está cadastrado. Se foi você, entre na sua conta ou use “Esqueci minha senha”.",
    ignore: "Se não foi você, nenhuma ação é necessária: nada foi alterado.",
  },
};

export function renderMail(m: MailMessage, siteUrl?: string): RenderedMail {
  const c = COPY[m.kind];
  const link = m.link ?? "";
  const text = [
    c.title,
    "",
    c.intro,
    ...(c.cta && link ? ["", `${c.cta.label}:`, link, "", c.cta.note] : []),
    "",
    c.ignore,
    "",
    "Orion Jurídico",
    ...(siteUrl ? [siteUrl] : []),
  ].join("\n");

  const button =
    c.cta && link
      ? `<tr><td style="padding:8px 0 4px"><a href="${escapeHtml(link)}" style="display:inline-block;background:${C.pri};color:#FFFFFF;font:700 15px/1 ${FONT};text-decoration:none;padding:14px 26px;border-radius:10px" target="_blank" rel="noopener">${escapeHtml(c.cta.label)}</a></td></tr>
<tr><td style="padding:14px 0 0;font:400 13px/1.5 ${FONT};color:${C.mut}">${escapeHtml(c.cta.note)}</td></tr>
<tr><td style="padding:18px 0 0;font:400 12px/1.5 ${FONT};color:${C.mut}">Se o botão não funcionar, copie e cole este endereço no navegador:<br><a href="${escapeHtml(link)}" style="color:${C.acc};word-break:break-all" target="_blank" rel="noopener">${escapeHtml(link)}</a></td></tr>`
      : "";

  const html = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(c.subject)}</title></head>
<body style="margin:0;padding:0;background:${C.bg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(c.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg}"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td style="padding:0 4px 20px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td width="34" height="34" align="center" valign="middle" style="width:34px;height:34px;background:${C.pri};border-radius:10px;color:#FFFFFF;font:700 16px/34px ${FONT}">O</td>
<td style="padding-left:10px;font:700 17px/1.1 ${FONT};color:${C.ink};letter-spacing:-0.01em">Orion Jurídico<div style="font:400 12px/1.4 ${FONT};color:${C.mut};margin-top:2px">Prazos e publicações</div></td>
</tr></table>
</td></tr>
<tr><td style="background:${C.surface};border-radius:14px;padding:32px 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="font:700 22px/1.25 ${FONT};color:${C.ink};letter-spacing:-0.01em;padding-bottom:12px">${escapeHtml(c.title)}</td></tr>
<tr><td style="font:400 15px/1.6 ${FONT};color:${C.ink};padding-bottom:16px">${escapeHtml(c.intro)}</td></tr>
${button}
</table>
</td></tr>
<tr><td style="padding:20px 8px 0;font:400 12px/1.6 ${FONT};color:${C.mut}">${escapeHtml(c.ignore)}<br>Esta é uma mensagem automática; não responda a este e-mail.<br>Orion Jurídico${siteUrl ? ` · <a href="${escapeHtml(siteUrl)}" style="color:${C.mut}">${escapeHtml(siteUrl.replace(/^https?:\/\//, ""))}</a>` : ""}</td></tr>
</table>
</td></tr></table>
</body></html>`;

  return { subject: c.subject, text, html };
}
