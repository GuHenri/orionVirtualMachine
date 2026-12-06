/**
 * Mapa EXPLÍCITO de rotas e regras de redirecionamento (módulo puro, usado por middleware, páginas e componentes).
 * Padrão: tudo o que não está na lista pública exige sessão (negação por padrão). O middleware é só uma barreira
 * otimista (existe cookie?); a autenticação e a autorização reais acontecem no servidor da API, a cada requisição.
 */
export const PUBLIC_PAGES = ["/login", "/cadastro", "/confirmar-email", "/recuperar-senha", "/redefinir-senha", "/privacidade", "/termos"] as const;

/** Ações públicas do BFF de autenticação (entrada, cadastro, e-mail e senha). O restante do BFF exige sessão. */
export const PUBLIC_AUTH_ACTIONS = ["cadastro", "cadastro/confirmar", "cadastro/cancelar", "entrar", "sair", "verificar-email", "reenviar-confirmacao", "recuperar-senha", "redefinir-senha"] as const;
export const PRIVATE_AUTH_GET = ["sessao", "onboarding"] as const;
export const PRIVATE_AUTH_POST = ["escritorios/selecionar", "onboarding/reenviar-confirmacao", "onboarding/descoberta"] as const;

/** Áreas internas para onde um `returnTo` pode apontar. */
export const PRIVATE_AREAS = ["/mission-control", "/prazos", "/decisao", "/notificacoes", "/pesquisa", "/laboratorio", "/onboarding", "/admin"] as const;
export const DEFAULT_LANDING = "/mission-control";

const within = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

export function isPublicPath(pathname: string): boolean {
  if (pathname === "/") return true;
  if (PUBLIC_PAGES.some((p) => within(pathname, p))) return true;
  if (pathname === "/api/bff/health") return true;
  if (pathname.startsWith("/api/bff/auth/")) {
    const action = pathname.slice("/api/bff/auth/".length);
    return (PUBLIC_AUTH_ACTIONS as readonly string[]).includes(action);
  }
  return false;
}

export type Access = { kind: "next"; private: boolean } | { kind: "redirect-login" } | { kind: "unauthorized" };

/** Barreira otimista: rota privada sem cookie de sessão -> login (páginas) ou 401 (BFF/API). */
export function decideAccess(pathname: string, hasSessionCookie: boolean): Access {
  if (isPublicPath(pathname)) return { kind: "next", private: false };
  if (hasSessionCookie) return { kind: "next", private: true };
  return pathname.startsWith("/api/") ? { kind: "unauthorized" } : { kind: "redirect-login" };
}

/**
 * Destino pós-login SEGURO: só caminho interno (começa com uma única "/"), sem esquema, sem "//", sem barra invertida, sem
 * caracteres de controle (também após decodificar) e apontando para uma área privada conhecida. Qualquer outra coisa -> padrão.
 */
export function safeReturnTo(raw: unknown, fallback: string = DEFAULT_LANDING): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 512) return fallback;
  const bad = (v: string) => /[\u0000-\u001f\u007f\\]/.test(v) || v.startsWith("//") || !v.startsWith("/");
  if (bad(raw)) return fallback;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return fallback;
  }
  if (bad(decoded)) return fallback;
  let url: URL;
  try {
    url = new URL(raw, "http://orion.invalid");
  } catch {
    return fallback;
  }
  if (url.origin !== "http://orion.invalid") return fallback;
  if (!PRIVATE_AREAS.some((a) => within(url.pathname, a))) return fallback;
  return `${url.pathname}${url.search}`;
}

/** ACTIVE = nome da OAB confirmado no cadastro, identidade verificada ou conta antiga (D-040); ACTIVE_DECLARED = perfil restrito (inscrição já verificada para outra pessoa). */
export type SessionLike = { escopo: "TENANT" | "IDENTITY"; onboardingEstado: "ACTIVE" | "ACTIVE_DECLARED" | "EMAIL_UNVERIFIED" | "IDENTITY_REJECTED" };

/** Sessão que já pode operar (verificada ou autodeclarada). As capabilities de cada uma são decididas pela API. */
export function isOperating(s: SessionLike): boolean {
  return s.escopo === "TENANT" && (s.onboardingEstado === "ACTIVE" || s.onboardingEstado === "ACTIVE_DECLARED");
}

/** Etapa permitida para a sessão atual: escolher escritório, confirmar e-mail, aguardar verificação ou o painel. */
export function destinationFor(s: SessionLike): string {
  if (s.escopo === "IDENTITY") return "/escolher-escritorio";
  if (s.onboardingEstado === "EMAIL_UNVERIFIED") return "/confirmar-email";
  if (s.onboardingEstado === "IDENTITY_REJECTED") return "/onboarding/verificacao";
  if (s.onboardingEstado === "ACTIVE_DECLARED") return "/prazos"; // onde a descoberta automática aparece
  return DEFAULT_LANDING;
}

/** Para onde levar quem acabou de autenticar: o `returnTo` válido só se o cadastro já está liberado. */
export function landingFor(s: SessionLike, returnTo: unknown): string {
  return isOperating(s) ? safeReturnTo(returnTo, destinationFor(s)) : destinationFor(s);
}
