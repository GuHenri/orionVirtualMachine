import { forwardPrazosGet, forwardPrazosPost } from "../../forward";

type Ctx = { params: Promise<{ path: string[] }> };

/** Só estas rotas do monitoramento chegam à API; qualquer outra é recusada aqui (404), sem repassar. */
const GET_PATHS = new Set(["estado", "avisos"]);
const POST_PATHS = new Set(["ativar", "desativar", "atualizar", "avisos/lidos"]);

const notFound = () => Response.json({ code: "NOT_FOUND", message: "Rota inexistente." }, { status: 404, headers: { "cache-control": "no-store" } });

export async function GET(req: Request, ctx: Ctx) {
  const path = (await ctx.params).path.join("/");
  return GET_PATHS.has(path) ? forwardPrazosGet(req, `/monitoramento/${path}`) : notFound();
}

export async function POST(req: Request, ctx: Ctx) {
  const path = (await ctx.params).path.join("/");
  return POST_PATHS.has(path) ? forwardPrazosPost(req, `/monitoramento/${path}`) : notFound();
}
