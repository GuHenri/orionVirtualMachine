import { forwardGet, forwardPost } from "../../../../lib/forward";

/** Listagem das análises do escritório (filtros `processo`, `status`, `pagina`, `limite` validados pela API). */
export async function GET(req: Request) {
  return forwardGet(req, "/v1/analises-processuais");
}

/**
 * Gera uma análise. O corpo leva o teor colado pelo advogado: o BFF só repassa, sem log nem cache, e a API não o persiste.
 * Prazo maior que o padrão: a chamada ao modelo pode demorar.
 */
export async function POST(req: Request) {
  return forwardPost(req, "/v1/analises-processuais", 60_000);
}
