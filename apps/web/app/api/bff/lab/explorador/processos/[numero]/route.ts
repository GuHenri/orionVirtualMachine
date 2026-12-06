import { forwardLabGet } from "../../../forward";

export async function GET(req: Request, ctx: { params: Promise<{ numero: string }> }) {
  const { numero } = await ctx.params;
  // O número CNJ tem só dígitos, pontos e hífen; qualquer outra coisa nem chega ao backend.
  if (!/^[\d.-]{20,25}$/.test(numero)) {
    return Response.json({ code: "VALIDATION_ERROR", message: "Número de processo inválido." }, { status: 400 });
  }
  return forwardLabGet(req, `explorador/processos/${encodeURIComponent(numero)}`);
}
