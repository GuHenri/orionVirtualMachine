import { forwardGet } from "../../../../../lib/forward";

/** Processos acompanhados pelo escritório para a análise automática com IA, com a cota do dia. */
export async function GET(req: Request) {
  return forwardGet(req, "/v1/analises-processuais/processos");
}
