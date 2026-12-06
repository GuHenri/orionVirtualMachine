import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { destinationFor, isOperating, type SessionLike } from "./routes";

const API = process.env.API_URL ?? "http://127.0.0.1:3001";

export type SessionInfo =
  | (SessionLike & { escopo: "TENANT"; nome: string; perfil: string; capacidades: string[]; nivelDeIdentidade?: "AUTODECLARADA" | "VERIFICADA" | null })
  | (SessionLike & { escopo: "IDENTITY"; escritorios: { id: string; nome: string; perfil: string }[] });

/** Consulta a sessão NA API (nunca confia só no cookie). Qualquer falha = sem sessão (falha fechada). */
export async function getSession(): Promise<SessionInfo | null> {
  const jid = (await cookies()).get("jid")?.value;
  if (!jid) return null;
  try {
    const res = await fetch(`${API}/v1/auth/sessao`, { headers: { cookie: `jid=${jid}` }, cache: "no-store", signal: AbortSignal.timeout(8_000) });
    return res.ok ? ((await res.json()) as SessionInfo) : null;
  } catch {
    return null;
  }
}

/** ACTIVE = só identidade verificada; OPERATING = verificada ou autodeclarada; ONBOARDING = qualquer sessão com escritório. */
type Allow = "ACTIVE" | "OPERATING" | "ONBOARDING" | "IDENTITY";

/**
 * Guarda de página no SERVIDOR. Sem sessão válida (inclusive expirada ou revogada): /login?returnTo=<rota>. Com sessão, mas
 * fora da etapa permitida (e-mail por confirmar, OAB pendente, escritório por escolher): vai para a etapa pendente.
 * Chame em cada `page.tsx` privada: layouts não rodam de novo em navegações internas.
 */
export async function requireSession(allow: Allow): Promise<SessionInfo> {
  const path = (await headers()).get("x-orion-path") ?? "/";
  const session = await getSession();
  if (!session) redirect(`/login?returnTo=${encodeURIComponent(path)}`);
  const ok =
    (allow === "ACTIVE" && session.escopo === "TENANT" && session.onboardingEstado === "ACTIVE") ||
    (allow === "OPERATING" && isOperating(session)) ||
    (allow === "ONBOARDING" && session.escopo === "TENANT") ||
    (allow === "IDENTITY" && session.escopo === "IDENTITY");
  if (!ok) redirect(destinationFor(session));
  return session;
}

/** Páginas públicas de entrada: quem já está autenticado não as vê de novo. */
export async function redirectIfAuthenticated(): Promise<void> {
  const session = await getSession();
  if (session) redirect(destinationFor(session));
}
