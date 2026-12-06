import { normalizeOab, normalizeUf } from "../../deadlines/advocate-identity";
import type { DjenClient } from "../../legal-integrations/djen.client";

/**
 * Porta de consulta cadastral da OAB. Não existe API pública oficial do CNA: nenhum raspador é implementado. O único adaptador
 * real é uma REFERÊNCIA PROVISÓRIA derivada de publicações do DJEN (nome associado à OAB), que NÃO valida a inscrição.
 * Padrão `off`: sem consulta externa e o cadastro segue em estado pendente, sem inventar nome.
 */
export type OabLookupResult =
  | { status: "FOUND"; name: string; source: "DJEN_REFERENCE" }
  | { status: "NOT_FOUND" }
  | { status: "UNAVAILABLE" };

export interface OabRegistryLookup {
  lookup(uf: string, oab: string): Promise<OabLookupResult>;
}

export class OffOabRegistry implements OabRegistryLookup {
  async lookup(): Promise<OabLookupResult> {
    return { status: "UNAVAILABLE" };
  }
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

export class DjenReferenceRegistry implements OabRegistryLookup {
  constructor(private readonly djen: Pick<DjenClient, "collect">, private readonly now: () => Date = () => new Date(), private readonly windowDays = 90) {}

  async lookup(uf: string, oab: string): Promise<OabLookupResult> {
    const end = this.now();
    const start = new Date(end.getTime() - this.windowDays * 86_400_000);
    try {
      const col = await this.djen.collect({ numeroOab: oab, ufOab: uf, dataInicio: iso(start), dataFim: iso(end) }, { itensPorPagina: 100, maxPaginas: 1, pausaMs: 0 });
      if (col.falha) return { status: "UNAVAILABLE" };
      const votes = new Map<string, number>();
      for (const c of col.comunicacoes) {
        for (const a of c.advogados) {
          if (a.nome && normalizeOab(a.oab) === oab && normalizeUf(a.uf) === uf) votes.set(a.nome.trim(), (votes.get(a.nome.trim()) ?? 0) + 1);
        }
      }
      const best = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
      return best ? { status: "FOUND", name: best[0], source: "DJEN_REFERENCE" } : { status: "NOT_FOUND" };
    } catch {
      return { status: "UNAVAILABLE" };
    }
  }
}
