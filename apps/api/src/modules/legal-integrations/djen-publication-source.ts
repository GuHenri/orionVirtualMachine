import type { AnalysisInput } from "@juridico-ia/contracts";
import type { DjenClient } from "./djen.client";

const MAX_PUBLICATIONS = 4;
const MAX_CHARS_EACH = 5_000;

/**
 * Adaptador da porta `PublicationSource` da análise com IA (D-044) sobre o cliente DJEN que já existe: o teor das publicações
 * mais recentes do processo, para quando não há snapshot do DataJud. Uma chamada; falha da fonte = nenhuma publicação.
 * O teor é entrada NÃO CONFIÁVEL e só vive em memória (ADR 013): o serviço não o persiste.
 */
export function djenPublicationSource(djen: Pick<DjenClient, "search">) {
  return {
    async recent(processNumber: string): Promise<AnalysisInput["publications"]> {
      try {
        const r = await djen.search({ numeroProcesso: processNumber, pagina: 1 });
        if (r.upstream.failure) return [];
        return r.comunicacoes
          .filter((c) => c.texto && c.dataDisponibilizacao && /^\d{4}-\d{2}-\d{2}/.test(c.dataDisponibilizacao))
          .sort((a, b) => b.dataDisponibilizacao!.localeCompare(a.dataDisponibilizacao!))
          .slice(0, MAX_PUBLICATIONS)
          .map((c, i) => ({
            publicationRef: `djen-${c.id ?? i}`,
            availabilityDate: c.dataDisponibilizacao!.slice(0, 10),
            communicationType: c.tipoComunicacao ? c.tipoComunicacao.slice(0, 120) : null,
            text: c.texto!.slice(0, MAX_CHARS_EACH),
          }));
      } catch {
        return [];
      }
    },
  };
}
