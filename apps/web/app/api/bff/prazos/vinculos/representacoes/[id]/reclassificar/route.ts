import { badId, forwardPrazosPost } from "../../../../forward";

/** Reclassificação explícita do destinatário após corrigir um vínculo (só a classe; nunca promove nem confirma prazo). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return badId(id) ?? forwardPrazosPost(req, `/vinculos/representacoes/${id}/reclassificar`);
}
