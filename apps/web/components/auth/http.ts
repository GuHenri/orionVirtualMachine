/**
 * Cliente HTTP das telas de autenticação (BFF same-origin). Usa o CSRF já existente (cookie `jcsrf` -> `x-csrf-token`).
 * Nunca guarda senha, token ou OAB: os dados passam só pelo corpo da requisição.
 */
export type Result<T> = { ok: true; status: number; body: T } | { ok: false; status: number; code: string };

function csrfToken(): string {
  const match = /(?:^|;\s*)jcsrf=([^;]+)/.exec(document.cookie);
  return match ? decodeURIComponent(match[1]!) : "";
}

async function call<T>(method: "GET" | "POST", url: string, payload?: unknown): Promise<Result<T>> {
  try {
    const res = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: method === "GET" ? {} : { "content-type": "application/json", "x-csrf-token": csrfToken() },
      body: method === "GET" || payload === undefined ? undefined : JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => null)) as (T & { code?: string }) | null;
    if (!res.ok) return { ok: false, status: res.status, code: body?.code ?? `HTTP_${res.status}` };
    return { ok: true, status: res.status, body: (body ?? {}) as T };
  } catch {
    return { ok: false, status: 0, code: "API_UNREACHABLE" };
  }
}

export const postJson = <T = unknown>(url: string, payload?: unknown) => call<T>("POST", url, payload);
export const getJson = <T = unknown>(url: string) => call<T>("GET", url);

const MESSAGES: Record<string, string> = {
  INVALID_CREDENTIALS: "E-mail ou senha incorretos.",
  RATE_LIMITED: "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
  API_UNREACHABLE: "O serviço está indisponível no momento. Tente novamente em instantes.",
  VALIDATION_ERROR: "Confira os dados informados e tente novamente.",
  REGISTRATION_UNAVAILABLE: "O cadastro está temporariamente indisponível.",
  DRAFT_INVALID: "O cadastro expirou. Preencha os dados novamente.",
  TOKEN_EXPIRED: "O link expirou. Solicite um novo.",
  TOKEN_USED: "Este link já foi utilizado.",
  TOKEN_INVALID: "Link inválido.",
  CSRF: "A sessão de segurança expirou. Recarregue a página e tente de novo.",
  UNAUTHENTICATED: "Sua sessão expirou. Entre novamente.",
  AUTOMATION_DISABLED: "A busca automática está desligada neste ambiente.",
  AUTOMATION_BUSY: "Já há uma busca em andamento. Aguarde a conclusão.",
  AUTOMATION_RUNNING: "Já há uma busca em andamento neste escritório.",
  IDENTITY_NOT_VERIFIED: "Disponível apenas com identidade profissional verificada.",
  NO_ACTIVE_OAB: "Não há inscrição OAB ativa para esta conta.",
  ACCESS_DENIED: "Acesso negado.",
  POLICY_NOT_SATISFIED: "A verificação não satisfaz a política de aprovação.",
  OAB_ALREADY_VERIFIED: "Esta inscrição já está verificada para outra identidade.",
  CLAIM_NOT_PENDING: "O pedido não está mais pendente.",
};

export const friendly = (code: string): string => MESSAGES[code] ?? "Não foi possível concluir a operação. Tente novamente.";
