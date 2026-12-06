const API = process.env.API_URL ?? "http://127.0.0.1:3001";
const headers = { "cache-control": "no-store", "content-type": "application/json" };

export async function GET() {
  try {
    const res = await fetch(`${API}/v1/health`, { cache: "no-store", signal: AbortSignal.timeout(5_000) });
    return new Response(await res.text(), { status: res.status, headers });
  } catch {
    return Response.json({ code: "API_UNREACHABLE", message: "API do Orion indisponível." }, { status: 502, headers });
  }
}
