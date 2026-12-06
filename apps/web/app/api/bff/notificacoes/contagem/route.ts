import { forwardGet } from "../../../../../lib/forward";

/** Quantidade de notificações não lidas (badge do menu). */
export async function GET(req: Request) {
  return forwardGet(req, "/v1/notificacoes/contagem", 5_000);
}
