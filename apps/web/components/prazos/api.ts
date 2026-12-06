/**
 * Cliente HTTP das ações de vínculos (somente mutações e leituras via BFF same-origin). Usa a sessão e o CSRF já existentes
 * (cookie `jcsrf` -> cabeçalho `x-csrf-token`). Nada de segredo, OAB ou número de processo é guardado aqui: os dados passam só
 * pelo corpo da requisição.
 */
export type ApiResult<T> = { ok: true; status: number; body: T } | { ok: false; status: number; code: string };

function csrfToken(): string {
  const match = /(?:^|;\s*)jcsrf=([^;]+)/.exec(document.cookie);
  return match ? decodeURIComponent(match[1]!) : "";
}

export async function callApi<T>(method: "GET" | "POST", url: string, payload?: unknown, extraHeaders: Record<string, string> = {}): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: method === "GET" ? {} : { "content-type": "application/json", "x-csrf-token": csrfToken(), ...extraHeaders },
      body: method === "GET" || payload === undefined ? undefined : JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => null)) as (T & { code?: string }) | null;
    if (!res.ok || body === null) return { ok: false, status: res.status, code: body?.code ?? `HTTP_${res.status}` };
    return { ok: true, status: res.status, body: body as T };
  } catch {
    return { ok: false, status: 0, code: "API_UNREACHABLE" };
  }
}

/** Mensagens em português para cada falha possível das operações de vínculos. Nunca repete dados digitados. */
const MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: "Sua sessão expirou. Entre novamente no Orion.",
  CSRF: "A sessão de segurança expirou. Recarregue a página e tente de novo.",
  API_UNREACHABLE: "A API do Orion está indisponível no momento.",
  LINKS_DISABLED: "A gestão de vínculos está desligada neste ambiente.",
  DEADLINES_DISABLED: "O módulo de prazos está desligado neste ambiente.",
  IDENTITY_KEY_UNAVAILABLE: "O cadastro de advogados está indisponível: o chaveiro de identidade não está configurado neste ambiente.",
  ALREADY_EXISTS: "Esse registro já existe e está ativo. Use a correção, se for o caso.",
  ALREADY_INACTIVE: "Esse advogado já está desativado.",
  ALREADY_ENDED: "Esse vínculo já foi encerrado.",
  NO_CHANGE: "O polo informado é o mesmo do vínculo atual.",
  ADVOCATE_INACTIVE: "Esse advogado está desativado. Cadastre-o novamente para criar novos vínculos.",
  SIGILO_RESTRICTED: "O processo está sob segredo de justiça: a operação não é permitida (RF09).",
  NOT_FOUND: "Registro não encontrado. Ele pode ter sido alterado ou não pertencer ao seu escritório.",
  VALIDATION_ERROR: "Dados inválidos. Confira os campos e tente de novo.",
  TENANT_CLAIM_REJECTED: "Pedido recusado por segurança.",
  AUTOMATION_DISABLED: "A consulta automática está desligada neste ambiente.",
  AUTOMATION_BUSY: "Já há uma consulta automática em andamento. Aguarde a conclusão.",
  AUTOMATION_RUNNING: "Já há uma consulta automática em andamento neste escritório.",
};
export function friendlyError(status: number, code: string): string {
  if (MESSAGES[code]) return MESSAGES[code];
  if (status === 403) return "Seu perfil não tem a permissão de gestão de vínculos.";
  if (status === 409) return "A operação conflita com o estado atual do registro. Atualize a lista e tente de novo.";
  return `Não foi possível concluir a operação (erro ${status || "de rede"}).`;
}

/** O estado de acesso da seção: separa "ligado", "desligado neste ambiente" e "sem permissão". */
export type AccessState = "checking" | "ready" | "disabled" | "forbidden" | "unauthenticated" | "unavailable";
export function accessFrom(status: number, code: string): AccessState {
  if (status === 401 || code === "UNAUTHENTICATED") return "unauthenticated";
  if (code === "LINKS_DISABLED") return "disabled";
  if (status === 403) return "forbidden";
  return "unavailable";
}
