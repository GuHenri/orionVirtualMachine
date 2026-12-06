import { forwardGet } from "../../../../lib/forward";

/** BFF da pesquisa em processos: repassa só a sessão e a query string. Nenhuma fonte externa é consultada. */
export async function GET(req: Request) {
  return forwardGet(req, "/v1/pesquisa");
}
