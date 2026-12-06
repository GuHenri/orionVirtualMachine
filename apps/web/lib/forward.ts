const API = process.env.API_URL ?? "http://127.0.0.1:3001";
const NO_STORE = { "cache-control": "no-store" } as const;

const unreachable = () => Response.json({ code: "API_UNREACHABLE", message: "API do Orion indisponível." }, { status: 502, headers: NO_STORE });

const relay = async (res: Response) => new Response(await res.text(), { status: res.status, headers: { ...NO_STORE, "content-type": "application/json" } });

/** Só UUID chega à API: qualquer outro valor é recusado aqui (400), sem repassar. */
export function badId(id: string): Response | null {
  return /^[0-9a-f-]{36}$/i.test(id) ? null : Response.json({ code: "VALIDATION_ERROR", message: "Identificador inválido." }, { status: 400, headers: NO_STORE });
}

export const notFound = () => Response.json({ code: "NOT_FOUND", message: "Recurso indisponível" }, { status: 404, headers: NO_STORE });

/** Leitura: repassa só a sessão e a query string para `apiPath` (ex.: `/v1/prazos/alertas`). Nenhuma fonte externa é consultada. */
export async function forwardGet(req: Request, apiPath: string, timeoutMs = 15_000): Promise<Response> {
  const headers: Record<string, string> = {};
  const cookie = req.headers.get("cookie");
  if (cookie) headers.cookie = cookie;
  const search = new URL(req.url).search;
  try {
    return await relay(await fetch(`${API}${apiPath}${search}`, { headers, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) }));
  } catch {
    return unreachable();
  }
}

/** Escrita: repassa sessão, CSRF, a chave de idempotência (se houver) e o corpo JSON. A autorização é decidida pela API. */
export async function forwardPost(req: Request, apiPath: string, timeoutMs = 15_000): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  for (const h of ["cookie", "x-csrf-token", "idempotency-key"]) {
    const v = req.headers.get(h);
    if (v) headers[h] = v;
  }
  try {
    return await relay(await fetch(`${API}${apiPath}`, { method: "POST", headers, body: await req.text(), cache: "no-store", signal: AbortSignal.timeout(timeoutMs) }));
  } catch {
    return unreachable();
  }
}
