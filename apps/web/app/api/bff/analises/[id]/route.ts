import { badId, forwardGet } from "../../../../../lib/forward";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return badId(id) ?? forwardGet(req, `/v1/analises-processuais/${id}`);
}
