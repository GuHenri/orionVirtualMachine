import { forwardPrazosGet } from "../forward";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  // Só UUID: qualquer outro valor nem chega à API.
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ code: "VALIDATION_ERROR", message: "Identificador inválido." }, { status: 400 });
  return forwardPrazosGet(req, `/${id}`);
}
