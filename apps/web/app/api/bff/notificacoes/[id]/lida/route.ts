import { badId, forwardPost } from "../../../../../../lib/forward";

/** Marca uma notificação como lida. Só UUID chega à API. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return badId(id) ?? forwardPost(req, `/v1/notificacoes/${id}/lida`);
}
