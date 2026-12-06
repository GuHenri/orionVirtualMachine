import { normalizeDatajudHit, type DatajudProcess, type DatajudResult } from "../datajud.client";
import type { UpstreamFailureCode } from "../upstream-http";

/** Apoio de testes: respostas sintéticas do DataJud (nenhum dado real). */
export function datajudHit(over: Record<string, unknown> = {}): DatajudProcess {
  return normalizeDatajudHit({
    _source: {
      id: "TJDFT_G1_x",
      numeroProcesso: "00000000020268070001",
      tribunal: "TJDFT",
      grau: "G1",
      nivelSigilo: 0,
      classe: { codigo: 1, nome: "Classe" },
      orgaoJulgador: { codigo: 7, nome: "Vara" },
      dataHoraUltimaAtualizacao: "2026-10-01T00:00:00.000Z",
      "@timestamp": "2026-10-02T00:00:00.000Z",
      movimentos: [
        { codigo: 1, nome: "A", dataHora: "2026-01-01T00:00:00.000Z" },
        { codigo: 2, nome: "B", dataHora: "2026-02-01T00:00:00.000Z" },
      ],
      ...over,
    },
  });
}

export function movimentos(n: number): Record<string, unknown>[] {
  return Array.from({ length: n }, (_, i) => ({ codigo: i + 1, nome: `m${i}`, dataHora: `2026-01-${String((i % 28) + 1).padStart(2, "0")}T00:00:00.000Z` }));
}

export const PARTIAL_SHARDS = { shardsTotal: 3, shardsFalhos: 1, timedOut: false };

export function datajudResult(
  over: Partial<DatajudResult> & { failure?: UpstreamFailureCode; numero?: string } = {},
): DatajudResult {
  const { failure, numero, ...rest } = over;
  const processos = rest.processos ?? [datajudHit(numero ? { numeroProcesso: numero } : {})];
  return {
    source: "datajud",
    query: { numeroProcesso: numero ?? "00000000020268070001" },
    upstream: {
      httpStatus: failure ? 503 : 200,
      durationMs: 1,
      attempts: 1,
      body: undefined,
      rawText: "",
      failure: failure ? { code: failure, message: "x" } : undefined,
    },
    total: failure ? null : processos.length,
    processos: failure ? [] : processos,
    parcial: null,
    raw: null,
    ...rest,
  };
}
