import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { DatajudProcess, DatajudResult } from "./datajud.client";
import type { DjenCommunication, DjenResult } from "./djen.client";
import type { JurisprudenciaDecision, JurisprudenciaResult } from "./jurisprudencia.client";
import type { UpstreamResult } from "./upstream-http";

/**
 * Explorador de evidências: monta uma visão consolidada a partir de JSONs JÁ coletados
 * (pasta `evidencias/`, ignorada pelo git). Nunca consulta as APIs externas.
 * Cada dado carrega sua fonte; nada é inferido ou preenchido quando a fonte não entregou.
 */

export type SourceId = "djen" | "datajud" | "jurisprudencia";
export type CoverageStatus = "ok" | "sem-dados" | "parcial" | "erro" | "timeout";

export type Coverage = {
  status: CoverageStatus;
  httpStatus: number | null;
  durationMs: number | null;
  attempts: number | null;
  mensagem: string;
  /** Registro de tentativa anterior quando a coleta repetiu a consulta. */
  tentativaAnterior?: string;
};

export type Sourced<T> = { valor: T; fonte: SourceId } | null;

export type ExplorerProcessRow = {
  numero: string;
  mascara: string;
  classe: Sourced<string>;
  orgaoJulgador: Sourced<string>;
  graus: string[];
  ultimaPublicacao: { data: string | null; tipo: string | null } | null;
  contagens: { publicacoes: number; movimentacoes: number; decisoes: number };
  cobertura: Record<SourceId, Coverage>;
};

export type ExplorerOverview = {
  geradoEm: string | null;
  consulta: { oab: string | null; uf: string | null; nomeAdvogado: string | null };
  comunicacoesNaFonte: number | null;
  comunicacoesColetadas: number;
  processos: number;
  movimentacoes: number;
  decisoes: number;
  integracoes: Record<SourceId, { consultas: number; ok: number; semDados: number; parcial: number; erro: number; timeout: number }>;
};

export type ExplorerDataset = { overview: ExplorerOverview; processos: ExplorerProcessRow[] };

export type ExplorerMovement = { grau: string | null; data: string | null; codigo: number | null; descricao: string | null };

export type ExplorerProcessDetail = {
  numero: string;
  mascara: string;
  cobertura: Record<SourceId, Coverage>;
  datajud: { processos: DatajudProcess[] };
  movimentacoes: ExplorerMovement[];
  publicacoes: Omit<DjenCommunication, "raw">[];
  decisoes: Omit<JurisprudenciaDecision, "raw">[];
  raw: { djen: unknown[]; datajud: unknown; jurisprudencia: unknown };
};

type CrossEntry = {
  numero: string;
  mascara: string;
  jurisprudencia: JurisprudenciaResult;
  datajud: DatajudResult;
  datajudTentativaAnterior?: { httpStatus: number | null; failure: string | null; parcial: unknown };
};
export type CrossFile = { geradoEm?: string; djenPaginas?: DjenResult[]; processos: CrossEntry[] };

export class EvidenceNotFoundError extends Error {
  readonly code = "EVIDENCE_NOT_FOUND";
}

function describeUpstream(u: UpstreamResult, ok: boolean, extra?: { parcial?: boolean }): Pick<Coverage, "status" | "mensagem"> {
  if (u.failure) {
    return { status: u.failure.code === "TIMEOUT" ? "timeout" : "erro", mensagem: u.failure.message };
  }
  if (extra?.parcial) {
    return { status: "parcial", mensagem: "Resposta parcial: partições da busca falharam; o resultado pode estar incompleto." };
  }
  return ok ? { status: "ok", mensagem: "Dados retornados pela fonte." } : { status: "sem-dados", mensagem: "A fonte respondeu sem resultados para este processo." };
}

function coverage(u: UpstreamResult, ok: boolean, extra?: { parcial?: boolean }): Coverage {
  return { ...describeUpstream(u, ok, extra), httpStatus: u.httpStatus, durationMs: u.durationMs, attempts: u.attempts };
}

function previousAttempt(entry: CrossEntry): string | undefined {
  const prev = entry.datajudTentativaAnterior;
  if (!prev) return undefined;
  const why = prev.failure ?? (prev.parcial ? "resposta parcial" : "sem resultado");
  return `Tentativa anterior: ${why}${prev.httpStatus ? ` (HTTP ${prev.httpStatus})` : ""}.`;
}

function groupPublications(pages: DjenResult[]) {
  const byProcess = new Map<string, { item: DjenCommunication; page: DjenResult }[]>();
  for (const page of pages) {
    for (const item of page.comunicacoes) {
      if (!item.numeroProcesso) continue;
      byProcess.set(item.numeroProcesso, [...(byProcess.get(item.numeroProcesso) ?? []), { item, page }]);
    }
  }
  return byProcess;
}

function sortedMovements(processos: DatajudProcess[]): ExplorerMovement[] {
  return processos
    .flatMap((p) => p.movimentos.map((m) => ({ grau: p.grau, data: m.data, codigo: m.codigo, descricao: m.descricao })))
    .sort((a, b) => (b.data ?? "").localeCompare(a.data ?? ""));
}

function rowFor(entry: CrossEntry, pubs: { item: DjenCommunication; page: DjenResult }[]): ExplorerProcessRow {
  const dj = entry.datajud;
  const ju = entry.jurisprudencia;
  const firstDj = dj.processos[0];
  const firstPub = pubs[0]?.item;
  const classe: Sourced<string> = firstDj?.classe
    ? { valor: firstDj.classe, fonte: "datajud" }
    : firstPub?.classe
      ? { valor: firstPub.classe, fonte: "djen" }
      : null;
  const orgao: Sourced<string> = firstDj?.orgaoJulgador
    ? { valor: firstDj.orgaoJulgador, fonte: "datajud" }
    : firstPub?.orgao
      ? { valor: firstPub.orgao, fonte: "djen" }
      : null;
  const latest = [...pubs].sort((a, b) => (b.item.dataDisponibilizacao ?? "").localeCompare(a.item.dataDisponibilizacao ?? ""))[0]?.item;
  const djenUpstream = pubs[0]?.page.upstream;
  const djenCoverage: Coverage = djenUpstream
    ? coverage(djenUpstream, pubs.length > 0)
    : { status: "sem-dados", httpStatus: null, durationMs: null, attempts: null, mensagem: "Processo não consta nas comunicações coletadas." };
  const djCov = coverage(dj.upstream, dj.processos.length > 0, { parcial: Boolean(dj.parcial) });
  const prev = previousAttempt(entry);
  if (prev) djCov.tentativaAnterior = prev;
  return {
    numero: entry.numero,
    mascara: entry.mascara,
    classe,
    orgaoJulgador: orgao,
    graus: dj.processos.map((p) => p.grau).filter((g): g is string => Boolean(g)),
    ultimaPublicacao: latest ? { data: latest.dataDisponibilizacao, tipo: latest.tipoComunicacao } : null,
    contagens: {
      publicacoes: pubs.length,
      movimentacoes: dj.processos.reduce((n, p) => n + p.movimentos.length, 0),
      decisoes: ju.decisoes.length,
    },
    cobertura: { djen: djenCoverage, datajud: djCov, jurisprudencia: coverage(ju.upstream, ju.decisoes.length > 0) },
  };
}

export function buildDataset(cross: CrossFile, djenPages: DjenResult[]): ExplorerDataset {
  const pubs = groupPublications(djenPages);
  const processos = cross.processos.map((e) => rowFor(e, pubs.get(e.numero) ?? []));

  const tally = (id: SourceId) => {
    const rows = processos.map((r) => r.cobertura[id].status);
    const n = (s: CoverageStatus) => rows.filter((x) => x === s).length;
    return { consultas: rows.length, ok: n("ok"), semDados: n("sem-dados"), parcial: n("parcial"), erro: n("erro"), timeout: n("timeout") };
  };

  const firstAdv = djenPages.flatMap((p) => p.comunicacoes).flatMap((c) => c.advogados).find((a) => a.oab);
  return {
    overview: {
      geradoEm: cross.geradoEm ?? null,
      consulta: { oab: firstAdv?.oab ?? null, uf: firstAdv?.uf ?? null, nomeAdvogado: firstAdv?.nome ?? null },
      comunicacoesNaFonte: djenPages[0]?.total ?? null,
      comunicacoesColetadas: djenPages.reduce((n, p) => n + p.comunicacoes.length, 0),
      processos: processos.length,
      movimentacoes: processos.reduce((n, r) => n + r.contagens.movimentacoes, 0),
      decisoes: processos.reduce((n, r) => n + r.contagens.decisoes, 0),
      integracoes: { djen: tally("djen"), datajud: tally("datajud"), jurisprudencia: tally("jurisprudencia") },
    },
    processos,
  };
}

export function buildDetail(cross: CrossFile, djenPages: DjenResult[], numeroOuMascara: string): ExplorerProcessDetail | null {
  const wanted = numeroOuMascara.replace(/[\s.-]/g, "");
  const entry = cross.processos.find((e) => e.numero === wanted);
  if (!entry) return null;
  const pubs = groupPublications(djenPages).get(entry.numero) ?? [];
  const row = rowFor(entry, pubs);
  return {
    numero: entry.numero,
    mascara: entry.mascara,
    cobertura: row.cobertura,
    datajud: { processos: entry.datajud.processos },
    movimentacoes: sortedMovements(entry.datajud.processos),
    publicacoes: pubs
      .map(({ item }) => {
        const { raw: _raw, ...rest } = item;
        void _raw;
        return rest;
      })
      .sort((a, b) => (b.dataDisponibilizacao ?? "").localeCompare(a.dataDisponibilizacao ?? "")),
    decisoes: entry.jurisprudencia.decisoes.map((d) => {
      const { raw: _raw, ...rest } = d;
      void _raw;
      return rest;
    }),
    raw: {
      djen: pubs.map(({ item }) => item.raw),
      datajud: entry.datajud.raw,
      jurisprudencia: entry.jurisprudencia.raw,
    },
  };
}

/** Carrega os JSONs coletados (cache por mtime). Só leitura de arquivos locais. */
export class EvidenceStore {
  private cache?: { mtime: number; cross: CrossFile; djen: DjenResult[] };

  constructor(private readonly dir: string) {}

  load(): { cross: CrossFile; djen: DjenResult[] } {
    const crossPath = path.join(this.dir, "cruzamento-por-processo.json");
    const djenPath = path.join(this.dir, "djen-comunicacoes-oab.json");
    if (!existsSync(crossPath)) {
      throw new EvidenceNotFoundError("Arquivos de evidência não encontrados. Gere a pasta evidencias/integracoes-juridicas/dados-brutos primeiro.");
    }
    const mtime = Math.max(statSync(crossPath).mtimeMs, existsSync(djenPath) ? statSync(djenPath).mtimeMs : 0);
    if (!this.cache || this.cache.mtime !== mtime) {
      const cross = JSON.parse(readFileSync(crossPath, "utf8")) as CrossFile;
      const djen = existsSync(djenPath) ? (JSON.parse(readFileSync(djenPath, "utf8")) as DjenResult[]) : (cross.djenPaginas ?? []);
      this.cache = { mtime, cross, djen };
    }
    return { cross: this.cache.cross, djen: this.cache.djen };
  }

  dataset(): ExplorerDataset {
    const { cross, djen } = this.load();
    return buildDataset(cross, djen);
  }

  detail(numero: string): ExplorerProcessDetail | null {
    const { cross, djen } = this.load();
    return buildDetail(cross, djen, numero);
  }
}

export function defaultEvidenceDir(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): string {
  return env.LAB_EVIDENCE_DIR?.trim() || path.resolve(cwd, "../../evidencias/integracoes-juridicas/dados-brutos");
}
