import { notFound } from "../../../../../../lib/forward";
import { badId, forwardPrazosPost } from "../../forward";

/** Decisão humana sobre o prazo (`deadline:confirm`). Lista fechada: qualquer outra ação é 404 sem chegar à API. */
const ACOES = ["confirmar", "corrigir", "descartar"] as const;

export async function POST(req: Request, ctx: { params: Promise<{ id: string; acao: string }> }) {
  const { id, acao } = await ctx.params;
  if (!(ACOES as readonly string[]).includes(acao)) return notFound();
  return badId(id) ?? forwardPrazosPost(req, `/${id}/${acao}`);
}
