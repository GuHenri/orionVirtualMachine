import { forwardPrazosGet } from "../../forward";

/** Andamento das consultas automáticas (estado e contadores; nunca OAB, número de processo ou teor). */
export async function GET(req: Request) {
  return forwardPrazosGet(req, "/automacao/execucoes");
}
