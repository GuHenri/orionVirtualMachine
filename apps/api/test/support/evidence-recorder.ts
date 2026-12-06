import { closeSync, existsSync, fsyncSync, openSync, readFileSync, writeSync } from "node:fs";
import type { SnapshotCoverage } from "./snapshot-field-coverage";

/**
 * Evidências ANONIMIZADAS por consulta (uma linha JSON por processo consultado). Exportação para validações locais:
 * é separada da persistência do banco (que guarda o resultado conclusivo) e sobrevive a uma interrupção do processo,
 * porque cada registro é gravado e forçado a disco (fsync) ANTES de seguir. Nunca contém número de processo, OAB,
 * valores de campos, nomes ou texto: só contagens, códigos de falha e nomes de campos.
 */
export type EvidenceRecord = {
  t: string;
  idx: number;
  batch?: number;
  ms: number;
  conclusiva: boolean;
  parcial: boolean;
  falha: string | null;
  http: number | null;
  httpRequests: number;
  reconsultas: number;
  budgetEsgotado: boolean;
  retryAfterMs: number | null;
  total: number | null;
  movimentos: number;
  rssMb?: number;
  heapMb?: number;
  cobertura: SnapshotCoverage | null;
};

/** Grava uma linha e força a escrita em disco. Uma única escrita por registro (linha completa ou nada visível). */
export function appendEvidence(file: string, rec: object): void {
  const fd = openSync(file, "a");
  try {
    writeSync(fd, `${JSON.stringify(rec)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Lê as evidências; ignora uma última linha truncada (queda no meio da escrita) sem lançar. */
export function readEvidence(file: string): EvidenceRecord[] {
  if (!existsSync(file)) return [];
  const out: EvidenceRecord[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as EvidenceRecord);
    } catch {
      /* linha truncada por interrupção */
    }
  }
  return out;
}

export type EvidenceSummary = {
  consultas: number;
  httpRequests: number;
  reconsultasInternas: number;
  conclusivasComDados: number;
  conclusivasSemResultado: number;
  parciais: number;
  incompletas: number;
  orcamentoEsgotado: number;
  falhasPorCodigo: Record<string, number>;
  snapshotsComCobertura: number;
  movimentosTotais: number;
  camposPreenchidosPorSnapshot: Record<string, number>;
  subcampos: Record<string, number>;
  movimentosComCampo: Record<string, number>;
};

/** Reconstrói as métricas agregadas SÓ a partir das evidências (não depende do banco nem de memória do processo). */
export function summarizeEvidence(records: EvidenceRecord[]): EvidenceSummary {
  const s: EvidenceSummary = {
    consultas: records.length, httpRequests: 0, reconsultasInternas: 0, conclusivasComDados: 0, conclusivasSemResultado: 0, parciais: 0, incompletas: 0,
    orcamentoEsgotado: 0, falhasPorCodigo: {}, snapshotsComCobertura: 0, movimentosTotais: 0, camposPreenchidosPorSnapshot: {}, subcampos: {}, movimentosComCampo: {},
  };
  for (const r of records) {
    s.httpRequests += r.httpRequests;
    s.reconsultasInternas += r.reconsultas;
    if (r.budgetEsgotado) s.orcamentoEsgotado += 1;
    if (r.falha) s.falhasPorCodigo[r.falha] = (s.falhasPorCodigo[r.falha] ?? 0) + 1;
    if (r.parcial) s.parciais += 1;
    else if (!r.conclusiva) s.incompletas += 1;
    else if ((r.total ?? 0) > 0) s.conclusivasComDados += 1;
    else s.conclusivasSemResultado += 1;
    for (const p of r.cobertura?.processos ?? []) {
      s.snapshotsComCobertura += 1;
      s.movimentosTotais += p.movimentos;
      for (const [k, v] of Object.entries(p.campos)) if (v === "preenchido") s.camposPreenchidosPorSnapshot[k] = (s.camposPreenchidosPorSnapshot[k] ?? 0) + 1;
      for (const [k, v] of Object.entries(p.subcampos)) s.subcampos[k] = (s.subcampos[k] ?? 0) + v;
      for (const [k, v] of Object.entries(p.movimentosPorCampo)) s.movimentosComCampo[k] = (s.movimentosComCampo[k] ?? 0) + v;
    }
  }
  return s;
}
