import { forwardGet, forwardPost } from "../../../../lib/forward";

export { badId } from "../../../../lib/forward";

/** BFF de prazos (leitura): repassa só a sessão e a query string. Nenhuma fonte externa é consultada. */
export function forwardPrazosGet(req: Request, path: string): Promise<Response> {
  return forwardGet(req, `/v1/prazos${path}`);
}

/** BFF de prazos (escrita): repassa sessão, CSRF e a chave de idempotência, se houver. */
export function forwardPrazosPost(req: Request, path: string): Promise<Response> {
  return forwardPost(req, `/v1/prazos${path}`);
}
