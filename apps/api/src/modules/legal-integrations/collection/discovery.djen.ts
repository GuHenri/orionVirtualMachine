import { LabInputError, normalizeCnjNumber } from "../datajud.client";
import type { DjenCollection } from "../djen.client";
import type { CollectionQuery, DiscoveredProcess, DiscoveryPage, ProcessDiscoverySource } from "./collection.ports";

/** O que o adaptador usa do `DjenClient` (aceita o cliente real ou um dublê). */
export interface DjenCollector {
  collect(input: unknown, opts?: { itensPorPagina?: 5 | 100; maxPaginas?: number; pausaMs?: number }): Promise<DjenCollection>;
}

/** Falhas em que repetir a consulta não adianta (mesma regra do DataJud). */
const PERMANENT = new Set(["BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN", "INVALID_JSON"]);

/** `yyyy-mm-dd` a partir de `yyyy-mm-dd...` ou `dd/mm/aaaa`; null quando a fonte não informou de forma reconhecível. */
export function publicationDate(value: string | null): string | null {
  if (!value) return null;
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  if (iso) return iso[1]!;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(value);
  return br ? `${br[3]}-${br[2]}-${br[1]}` : null;
}

/**
 * Descoberta de processos pelo DJEN (consulta por OAB). Lê UMA página por chamada para o orquestrador gravar
 * checkpoint a cada uma. Minimização (LGPD): da comunicação sai apenas o número do processo e a data de
 * disponibilização; partes, advogados, teor e JSON bruto são descartados aqui, antes de qualquer persistência.
 */
export class DjenDiscoverySource implements ProcessDiscoverySource {
  constructor(private readonly djen: DjenCollector) {}

  async fetchPage(query: CollectionQuery, pagina: number): Promise<DiscoveryPage> {
    const size = query.itensPorPagina ?? 100;
    let collection: DjenCollection;
    try {
      collection = await this.djen.collect(
        { numeroOab: query.numeroOab, ufOab: query.ufOab, pagina, ...(query.dataInicio ? { dataInicio: query.dataInicio } : {}) },
        { itensPorPagina: size, maxPaginas: 1, pausaMs: 0 },
      );
    } catch (err) {
      if (err instanceof LabInputError) return failed(pagina, "BAD_REQUEST", false);
      throw err;
    }
    if (collection.falha) {
      return failed(pagina, collection.falha.code, !PERMANENT.has(collection.falha.code));
    }

    const processes: DiscoveredProcess[] = [];
    let descartados = collection.paginas.reduce((n, p) => n + p.foraDoEscopo, 0);
    for (const c of collection.comunicacoes) {
      const digits = c.numeroProcesso?.replace(/[^0-9]/g, "") ?? "";
      if (digits === "") {
        descartados += 1;
        continue;
      }
      const ultimaPublicacao = publicationDate(c.dataDisponibilizacao);
      try {
        processes.push({ numero: normalizeCnjNumber(digits), ultimaPublicacao });
      } catch {
        processes.push({ numero: digits, ultimaPublicacao, invalido: true });
      }
    }
    return {
      processes,
      descartados,
      totalNaFonte: collection.total,
      totalTruncado: collection.totalTruncado,
      proximaPagina: collection.motivoParada === "completo" ? null : collection.proximaPagina,
      janelaEsgotada: collection.motivoParada === "limite-de-taxa",
      failure: null,
    };
  }
}

function failed(pagina: number, code: string, retryable: boolean): DiscoveryPage {
  return { processes: [], descartados: 0, totalNaFonte: null, totalTruncado: false, proximaPagina: pagina, janelaEsgotada: false, failure: { code, retryable } };
}
