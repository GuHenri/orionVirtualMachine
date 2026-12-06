import { forwardPrazosPost } from "../../forward";

/** Cadastro da OAB + consulta automática. A OAB só atravessa no corpo; a autorização e as flags são validadas no backend. */
export async function POST(req: Request) {
  return forwardPrazosPost(req, "/automacao/oab");
}
