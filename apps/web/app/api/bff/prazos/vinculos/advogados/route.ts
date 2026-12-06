import { forwardPrazosGet, forwardPrazosPost } from "../../forward";

/** Advogados monitorados (identidade só como máscara). A autorização e a flag são validadas no backend. */
export async function GET(req: Request) {
  return forwardPrazosGet(req, "/vinculos/advogados");
}

export async function POST(req: Request) {
  return forwardPrazosPost(req, "/vinculos/advogados");
}
