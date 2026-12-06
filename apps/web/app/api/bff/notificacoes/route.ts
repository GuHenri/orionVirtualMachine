import { forwardGet } from "../../../../lib/forward";

/** Caixa de entrada do usuário da sessão (filtros `naoLidas`, `limite` validados pela API). */
export async function GET(req: Request) {
  return forwardGet(req, "/v1/notificacoes");
}
