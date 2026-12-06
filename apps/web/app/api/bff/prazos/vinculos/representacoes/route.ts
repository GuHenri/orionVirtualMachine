import { forwardPrazosGet, forwardPrazosPost } from "../../forward";

/** Vínculos de polo (processo só como máscara na resposta). O número completo, quando necessário, vai só no corpo do POST. */
export async function GET(req: Request) {
  return forwardPrazosGet(req, "/vinculos/representacoes");
}

export async function POST(req: Request) {
  return forwardPrazosPost(req, "/vinculos/representacoes");
}
