import { badId, forwardPost, notFound } from "../../../../../../lib/forward";

/** Decisões humanas sobre a análise. Lista fechada: qualquer outra ação é 404 sem chegar à API. */
const ACOES = ["rejeitar", "aprovar", "publicar"] as const;

export async function POST(req: Request, ctx: { params: Promise<{ id: string; acao: string }> }) {
  const { id, acao } = await ctx.params;
  if (!(ACOES as readonly string[]).includes(acao)) return notFound();
  return badId(id) ?? forwardPost(req, `/v1/analises-processuais/${id}/${acao}`);
}
