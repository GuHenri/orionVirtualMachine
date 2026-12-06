import { forwardPost } from "../../../../../lib/forward";

/** Marca todas as notificações do usuário como lidas (exige CSRF, conferido pela API). */
export async function POST(req: Request) {
  return forwardPost(req, "/v1/notificacoes/lidas");
}
