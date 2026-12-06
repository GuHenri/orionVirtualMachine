import type { Confidentiality } from "@juridico-ia/domain";
import type { DatajudClient, DatajudResult } from "../legal-integrations/datajud.client";
import type { DjenClient, DjenCommunication } from "../legal-integrations/djen.client";
import type { IngestInput, IngestResult } from "../deadlines/deadlines.service";

/**
 * Orquestração pura OAB → processos recentes → sigilo → prazos. Só COMPÕE os clientes e o `ingest` existentes (portas injetadas);
 * não altera nenhum deles. A OAB existe apenas nos argumentos desta execução: nunca é persistida, registrada em log nem devolvida.
 * Nada é confirmado: o `ingest` produz somente sugestões informativas/pendentes de revisão.
 */
export type RunnerLimits = { maxProcesses: number; windowDays: number; maxWindows: number; datajudIntervalMs: number; djenPauseMs: number };

export type RunnerDeps = {
  djen: Pick<DjenClient, "collect">;
  datajud: Pick<DatajudClient, "searchByNumber">;
  ingest: (input: IngestInput) => Promise<IngestResult>;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
  limits: RunnerLimits;
  onProgress: (p: RunnerProgress) => Promise<void>;
  /**
   * Guarda o resultado do DataJud JÁ consultado (sigilo e snapshot) para os demais módulos (ex.: análise com IA), sem nova
   * consulta. Opcional; falha ao guardar nunca derruba a execução.
   */
  remember?: (processNumber: string, result: DatajudResult, lastPublication: string) => Promise<void>;
};

export type RunnerProgress = {
  stage: "DISCOVERY" | "ANALYSIS" | "DONE";
  processesFound: number;
  processesDone: number;
  publicationsRead: number;
  deadlinesCreated: number;
  notPersisted: number;
  sigiloUnverified: number;
};

export type RunnerOutcome = { status: "COMPLETED" | "PARTIAL" | "FAILED"; failureCode: string | null; progress: RunnerProgress };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const DAY = 86_400_000;

/** Sigilo a partir do DataJud: qualquer nível > 0 restringe; público só com nível 0 informado e nenhum restrito. Sem dado conclusivo: desconhecido (fail-closed). */
export function confidentialityFromLevels(levels: (number | null)[]): Confidentiality {
  const known = levels.filter((n): n is number => n !== null);
  if (known.some((n) => n > 0)) return "RESTRICTED";
  return known.includes(0) ? "PUBLIC" : "UNKNOWN";
}

/** Entrada do `ingest` a partir de uma comunicação do DJEN. Compartilhada pela busca por OAB e pelo monitoramento contínuo. */
export function toIngestInput(c: DjenCommunication, numero: string, confidentiality: Confidentiality): IngestInput {
  return {
    publicationRef: String(c.id),
    processNumber: numero,
    availabilityDate: c.dataDisponibilizacao!,
    communicationType: c.tipoComunicacao ?? "",
    ...(c.tipoDocumento ? { documentType: c.tipoDocumento } : {}),
    text: c.texto,
    confidentiality,
    participants: {
      recipientPoles: c.destinatarios.map((d) => d.polo).filter((p): p is string => p !== null),
      advocates: c.advogados.filter((a): a is { nome: string | null; oab: string; uf: string } => a.oab !== null && a.uf !== null).map((a) => ({ uf: a.uf, oab: a.oab })),
    },
  };
}

export async function runAutomation(target: { uf: string; oab: string }, deps: RunnerDeps): Promise<RunnerOutcome> {
  const { limits } = deps;
  const progress: RunnerProgress = { stage: "DISCOVERY", processesFound: 0, processesDone: 0, publicationsRead: 0, deadlinesCreated: 0, notPersisted: 0, sigiloUnverified: 0 };
  let partial = false;
  let failureCode: string | null = null;

  // 1. Descoberta por janelas de 7 dias, da mais recente para trás (a primeira página do DJEN não é ordenada por data).
  const seen = new Set<number>();
  const comms: DjenCommunication[] = [];
  const processes = new Set<string>();
  let end = deps.now();
  for (let w = 0; w < limits.maxWindows && processes.size < limits.maxProcesses; w += 1) {
    const start = new Date(end.getTime() - (limits.windowDays - 1) * DAY);
    if (w > 0) await deps.sleep(limits.djenPauseMs);
    const col = await deps.djen.collect({ numeroOab: target.oab, ufOab: target.uf, dataInicio: iso(start), dataFim: iso(end) }, { itensPorPagina: 100, maxPaginas: 5, pausaMs: limits.djenPauseMs });
    if (col.falha && col.comunicacoes.length === 0) {
      if (w === 0) return { status: "FAILED", failureCode: "DJEN_UNAVAILABLE", progress };
      partial = true;
      failureCode = "DJEN_INCOMPLETE";
      break;
    }
    if (!col.completa) {
      partial = true;
      failureCode = "DJEN_INCOMPLETE";
    }
    for (const c of col.comunicacoes) {
      if (c.id === null || !c.numeroProcesso || !c.dataDisponibilizacao) continue;
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      comms.push(c);
      processes.add(c.numeroProcesso);
    }
    end = new Date(start.getTime() - DAY);
    progress.processesFound = Math.min(processes.size, limits.maxProcesses);
    await deps.onProgress(progress);
  }

  // 2. Seleção: os N processos com publicação mais recente.
  const lastPub = new Map<string, string>();
  for (const c of comms) lastPub.set(c.numeroProcesso!, [lastPub.get(c.numeroProcesso!) ?? "", c.dataDisponibilizacao!].sort().at(-1)!);
  const selected = [...lastPub.entries()].sort((a, b) => b[1].localeCompare(a[1])).slice(0, limits.maxProcesses).map(([n]) => n);
  progress.processesFound = selected.length;
  progress.stage = "ANALYSIS";
  await deps.onProgress(progress);

  // 3. Por processo: sigilo no DataJud (1 por vez, espaçado; para após 2 respostas 429) e ingestão das publicações dele.
  let rateLimited = 0;
  for (const [i, numero] of selected.entries()) {
    let confidentiality: Confidentiality = "UNKNOWN";
    if (rateLimited < 2) {
      if (i > 0) await deps.sleep(limits.datajudIntervalMs);
      try {
        const res = await deps.datajud.searchByNumber(numero);
        if (deps.remember) await deps.remember(numero, res, lastPub.get(numero)!).catch(() => undefined);
        if (res.upstream.httpStatus === 429 || res.upstream.failure?.code === "RATE_LIMITED") rateLimited += 1;
        confidentiality = confidentialityFromLevels(res.processos.map((p) => p.nivelSigilo));
      } catch {
        // Falha pontual do DataJud não derruba a execução: o sigilo fica desconhecido e o prazo vai para conferência humana.
      }
    }
    if (confidentiality === "UNKNOWN") progress.sigiloUnverified += 1;
    for (const c of comms.filter((x) => x.numeroProcesso === numero)) {
      const input = toIngestInput(c, numero, confidentiality);
      const r = await deps.ingest(input);
      progress.publicationsRead += 1;
      if (r.action === "CREATED") progress.deadlinesCreated += 1;
      if (r.action === "NOT_PERSISTED") progress.notPersisted += 1;
    }
    progress.processesDone += 1;
    await deps.onProgress(progress);
  }
  if (rateLimited >= 2) {
    partial = true;
    failureCode = failureCode ?? "DATAJUD_RATE_LIMITED";
  }
  progress.stage = "DONE";
  await deps.onProgress(progress);
  return { status: partial ? "PARTIAL" : "COMPLETED", failureCode, progress };
}
