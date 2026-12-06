import { PRIVATE_AUTH_GET, PRIVATE_AUTH_POST, PUBLIC_AUTH_ACTIONS } from "./routes";

const API = process.env.API_URL ?? "http://127.0.0.1:3001";
const NO_STORE = { "cache-control": "no-store" } as const;

const unreachable = () => Response.json({ code: "API_UNREACHABLE", message: "API do Orion indisponível." }, { status: 502, headers: NO_STORE });
const notFound = () => Response.json({ code: "NOT_FOUND", message: "Recurso indisponível" }, { status: 404, headers: NO_STORE });

/**
 * BFF de autenticação: repassa só sessão, CSRF, corpo JSON e o IP do cliente (para o limite de tentativas). A lista de ações é
 * fechada: qualquer outro caminho é 404. As respostas nunca vão para cache, e os `Set-Cookie` da API são repassados.
 */
export async function forwardAuth(req: Request, method: "GET" | "POST", path: string): Promise<Response> {
  const allowed =
    method === "GET" ? (PRIVATE_AUTH_GET as readonly string[]).includes(path) : ([...PUBLIC_AUTH_ACTIONS, ...PRIVATE_AUTH_POST] as readonly string[]).includes(path);
  if (!allowed) return notFound();
  return relay(req, method, `/v1/auth/${path}`);
}

/** BFF administrativo de verificação da OAB: caminhos sob `/oab-verificacoes` e ids UUID; a API decide quem é revisor. */
export async function forwardAdmin(req: Request, method: "GET" | "POST", segments: string[]): Promise<Response> {
  const [root, id, action, ...rest] = segments;
  const okId = id === undefined || /^[0-9a-f-]{36}$/i.test(id);
  const okAction = action === undefined || action === "evidencias" || action === "decisao";
  if (root !== "oab-verificacoes" || !okId || !okAction || rest.length > 0) return notFound();
  return relay(req, method, `/v1/admin/${segments.join("/")}`);
}

async function relay(req: Request, method: "GET" | "POST", path: string): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  for (const h of ["cookie", "x-csrf-token"]) {
    const v = req.headers.get(h);
    if (v) headers[h] = v;
  }
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip");
  if (ip) headers["x-forwarded-for"] = ip;
  try {
    const res = await fetch(`${API}${path}`, { method, headers, body: method === "POST" ? await req.text() : undefined, cache: "no-store", signal: AbortSignal.timeout(20_000) });
    const out = new Headers({ ...NO_STORE, "content-type": res.headers.get("content-type") ?? "application/json" });
    const retry = res.headers.get("retry-after");
    if (retry) out.set("retry-after", retry);
    for (const c of res.headers.getSetCookie?.() ?? []) out.append("set-cookie", c);
    return new Response(res.status === 204 ? null : await res.text(), { status: res.status, headers: out });
  } catch {
    return unreachable();
  }
}
