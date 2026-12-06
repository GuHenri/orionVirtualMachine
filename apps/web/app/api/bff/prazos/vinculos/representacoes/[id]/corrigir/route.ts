import { badId, forwardPrazosPost } from "../../../../forward";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return badId(id) ?? forwardPrazosPost(req, `/vinculos/representacoes/${id}/corrigir`);
}
