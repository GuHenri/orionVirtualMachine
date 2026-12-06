import { NextResponse, type NextRequest } from "next/server";
import { decideAccess } from "./lib/routes";

/**
 * Atrás de proxy ou túnel, `nextUrl` traz o endereço interno do servidor (localhost:porta). O redirecionamento precisa
 * voltar para o endereço que o navegador usou, informado no cabeçalho Host.
 */
function comHostPublico(req: NextRequest) {
  const url = req.nextUrl.clone();
  const host = req.headers.get("host");
  if (!host || !URL.canParse(`http://${host}`)) return url;
  const publico = new URL(`http://${host}`);
  url.hostname = publico.hostname;
  url.port = publico.port;
  return url;
}

/**
 * Barreira otimista e negação por padrão: rota privada sem cookie de sessão vai ao login (ou 401 no BFF). NÃO substitui a
 * autorização: a API valida sessão, CSRF, capability e tenant em cada requisição, e as páginas conferem a sessão no servidor.
 * O caminho original segue em `x-orion-path` (sempre sobrescrito aqui; um valor enviado pelo cliente é descartado).
 */
export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const access = decideAccess(pathname, Boolean(req.cookies.get("jid")?.value));
  if (access.kind === "unauthorized") {
    return NextResponse.json({ code: "UNAUTHENTICATED", message: "Sessão ausente" }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  if (access.kind === "redirect-login") {
    const url = comHostPublico(req);
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("returnTo", `${pathname}${search}`);
    return NextResponse.redirect(url);
  }
  const forwarded = new Headers(req.headers);
  forwarded.set("x-orion-path", `${pathname}${search}`);
  const res = NextResponse.next({ request: { headers: forwarded } });
  // Conteúdo privado nunca é servido de cache compartilhado.
  res.headers.set("Cache-Control", "private, no-store, max-age=0");
  res.headers.set("Vary", "Cookie");
  return res;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
