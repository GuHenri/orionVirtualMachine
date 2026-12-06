const API = process.env.API_URL ?? "http://127.0.0.1:3001";

/** BFF (leitura): repassa só a sessão; usado pelo explorador, que lê dados já coletados. */
export async function forwardLabGet(req: Request, path: string): Promise<Response> {
  const headers: Record<string, string> = {};
  const cookie = req.headers.get("cookie");
  if (cookie) headers.cookie = cookie;
  try {
    const res = await fetch(`${API}/v1/lab/${path}`, { headers, cache: "no-store", signal: AbortSignal.timeout(30_000) });
    return new Response(await res.text(), {
      status: res.status,
      headers: { "cache-control": "no-store", "content-type": "application/json" },
    });
  } catch {
    return Response.json(
      { code: "API_UNREACHABLE", message: "API do Orion indisponível." },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}

/** BFF: repassa sessão e CSRF ao backend; as integrações externas ficam só no NestJS. */
export async function forwardLab(req: Request, path: string): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const cookie = req.headers.get("cookie");
  const csrf = req.headers.get("x-csrf-token");
  if (cookie) headers.cookie = cookie;
  if (csrf) headers["x-csrf-token"] = csrf;
  try {
    const res = await fetch(`${API}/v1/lab/${path}`, {
      method: "POST",
      headers,
      body: await req.text(),
      cache: "no-store",
      // Maior que o timeout do DataJud (60 s) mais a tentativa extra.
      signal: AbortSignal.timeout(150_000),
    });
    return new Response(await res.text(), {
      status: res.status,
      headers: { "cache-control": "no-store", "content-type": "application/json" },
    });
  } catch {
    return Response.json(
      { code: "API_UNREACHABLE", message: "API do Orion indisponível." },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}
