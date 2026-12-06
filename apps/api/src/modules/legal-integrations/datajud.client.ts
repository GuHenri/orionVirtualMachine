import { postJson, type FetchLike, type UpstreamResult } from "./upstream-http";
import type { LabConfig } from "./lab.config";

/** Complemento tabelado (TPU) de um movimento, ex.: tipo de distribuição. `valor` vem como número ou texto da fonte. */
export type DatajudMovementComplement = {
  codigo: number | null;
  descricao: string | null;
  valor: number | string | null;
  nome: string | null;
};

export type DatajudMovement = {
  data: string | null;
  codigo: number | null;
  descricao: string | null;
  /** Complementos tabelados do movimento; vazio quando a fonte não os informa. */
  complementos: DatajudMovementComplement[];
  /** Órgão julgador do movimento (pode diferir do órgão atual do processo); null quando ausente. */
  orgaoJulgador: { codigo: number | null; nome: string | null } | null;
};

export type DatajudProcess = {
  id: string | null;
  numeroProcesso: string | null;
  tribunal: string | null;
  grau: string | null;
  classe: string | null;
  assuntos: string[];
  orgaoJulgador: string | null;
  dataAjuizamento: string | null;
  nivelSigilo: number | null;
  sistema: string | null;
  formato: string | null;
  dataHoraUltimaAtualizacao: string | null;
  movimentos: DatajudMovement[];
  camposAusentes: string[];
  /** Código TPU da classe. Campos abaixo foram acrescentados sem alterar os anteriores. */
  classeCodigo: number | null;
  /** Assuntos com código TPU; `assuntos` continua só com os nomes. */
  assuntosDetalhe: { codigo: number | null; nome: string | null }[];
  orgaoJulgadorCodigo: number | null;
  orgaoJulgadorCodigoMunicipioIBGE: number | null;
  /** `@timestamp` do índice do DataJud (quando o CNJ ingeriu o registro); distinto de `dataHoraUltimaAtualizacao`. */
  timestamp: string | null;
};

export type DatajudResult = {
  source: "datajud";
  query: { numeroProcesso: string };
  upstream: UpstreamResult;
  total: number | null;
  processos: DatajudProcess[];
  /** O DataJud responde 200 mesmo com partições falhando; nesse caso a ausência de resultado não é conclusiva. */
  parcial: { shardsTotal: number; shardsFalhos: number; timedOut: boolean } | null;
  /** Reconsultas feitas por resposta incompleta (0 quando a primeira já foi conclusiva). */
  reconsultas?: number;
  /** Orçamento total de tempo por processo: `esgotado` indica que o orçamento impediu reconsultas ou encurtou requisições. */
  orcamento?: { esgotado: boolean; limiteMs: number; usadoMs: number };
  raw: unknown;
};

/** Conclusiva = a fonte respondeu sem falha e sem partições rejeitadas; só então "0 resultados" significa ausência. */
export function isConclusive(r: DatajudResult): boolean {
  return !r.upstream.failure && r.parcial === null;
}

/** Incompletude que costuma passar sozinha: partição rejeitada, 429, 5xx, timeout, rede. */
function isTransient(r: DatajudResult): boolean {
  const code = r.upstream.failure?.code;
  return !code || !["BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN", "INVALID_JSON"].includes(code);
}

/** Entre duas respostas incompletas, mantém a que traz mais processos; nunca troca dado por vazio. */
function better(current: DatajudResult, candidate: DatajudResult): DatajudResult {
  if (isConclusive(candidate)) return candidate;
  if (isConclusive(current)) return current;
  return candidate.processos.length > current.processos.length ? candidate : current;
}

export function detectPartial(body: unknown): DatajudResult["parcial"] {
  const b = body as { timed_out?: boolean; _shards?: { total?: number; failed?: number } } | undefined;
  const failed = b?._shards?.failed ?? 0;
  const timedOut = b?.timed_out === true;
  if (failed <= 0 && !timedOut) return null;
  return { shardsTotal: b?._shards?.total ?? 0, shardsFalhos: failed, timedOut };
}

export class LabInputError extends Error {
  readonly code = "VALIDATION_ERROR";
}
export class LabNotConfiguredError extends Error {
  readonly code = "INTEGRATION_NOT_CONFIGURED";
}

/** Aceita número CNJ formatado ou só dígitos; restringe ao TJDFT (J=8, TR=07). */
export function normalizeCnjNumber(input: string): string {
  const digits = input.replace(/[\s.-]/g, "");
  if (!/^\d{20}$/.test(digits)) {
    throw new LabInputError("Número CNJ deve ter 20 dígitos (NNNNNNN-DD.AAAA.J.TR.OOOO).");
  }
  if (digits.slice(13, 16) !== "807") {
    throw new LabInputError("Somente processos do TJDFT (segmento 8.07) podem ser consultados.");
  }
  return digits;
}

/** DataJud entrega dataAjuizamento como yyyyMMddHHmmss; converte para ISO sem inventar fuso. */
export function parseDatajudDate(value: unknown): string | null {
  if (typeof value !== "string" || value === "") return null;
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : value;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}
function named(v: unknown): string | null {
  return v && typeof v === "object" ? str((v as { nome?: unknown }).nome) : null;
}
/** Código numérico da fonte; aceita número ou texto numérico (o órgão do movimento traz o código como texto). */
function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^\d+$/.test(v)) return Number(v);
  return null;
}
function codeOf(v: unknown): number | null {
  return v && typeof v === "object" ? num((v as { codigo?: unknown }).codigo) : null;
}
function normalizeComplements(v: unknown): DatajudMovementComplement[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((c): c is Record<string, unknown> => c !== null && typeof c === "object")
    .map((c) => ({
      codigo: num(c.codigo),
      descricao: str(c.descricao),
      valor: typeof c.valor === "number" || typeof c.valor === "string" ? c.valor : null,
      nome: str(c.nome),
    }));
}
function normalizeMovementOrgan(v: unknown): DatajudMovement["orgaoJulgador"] {
  if (!v || typeof v !== "object") return null;
  const organ = { codigo: codeOf(v), nome: named(v) };
  return organ.codigo === null && organ.nome === null ? null : organ;
}

export function normalizeDatajudHit(hit: unknown): DatajudProcess {
  const src = ((hit as { _source?: Record<string, unknown> })?._source ?? {}) as Record<string, unknown>;
  const assuntos = Array.isArray(src.assuntos) ? src.assuntos.map(named).filter((n): n is string => n !== null) : [];
  const assuntosDetalhe = (Array.isArray(src.assuntos) ? src.assuntos : [])
    .map((a) => ({ codigo: codeOf(a), nome: named(a) }))
    .filter((a) => a.codigo !== null || a.nome !== null);
  const movimentos: DatajudMovement[] = (Array.isArray(src.movimentos) ? (src.movimentos as Record<string, unknown>[]) : [])
    .map((m) => ({
      data: str(m?.dataHora),
      codigo: typeof m?.codigo === "number" ? m.codigo : null,
      descricao: str(m?.nome),
      complementos: normalizeComplements(m?.complementosTabelados),
      orgaoJulgador: normalizeMovementOrgan(m?.orgaoJulgador),
    }))
    .sort((a, b) => (b.data ?? "").localeCompare(a.data ?? ""));
  const process: DatajudProcess = {
    id: str(src.id),
    numeroProcesso: str(src.numeroProcesso),
    tribunal: str(src.tribunal),
    grau: str(src.grau),
    classe: named(src.classe),
    assuntos,
    orgaoJulgador: named(src.orgaoJulgador),
    dataAjuizamento: parseDatajudDate(src.dataAjuizamento),
    nivelSigilo: typeof src.nivelSigilo === "number" ? src.nivelSigilo : null,
    sistema: named(src.sistema),
    formato: named(src.formato),
    dataHoraUltimaAtualizacao: str(src.dataHoraUltimaAtualizacao),
    movimentos,
    camposAusentes: [],
    classeCodigo: codeOf(src.classe),
    assuntosDetalhe,
    orgaoJulgadorCodigo: codeOf(src.orgaoJulgador),
    orgaoJulgadorCodigoMunicipioIBGE:
      src.orgaoJulgador && typeof src.orgaoJulgador === "object"
        ? num((src.orgaoJulgador as { codigoMunicipioIBGE?: unknown }).codigoMunicipioIBGE)
        : null,
    timestamp: str(src["@timestamp"]),
  };
  const checks: [string, boolean][] = [
    ["tribunal", process.tribunal === null],
    ["grau", process.grau === null],
    ["classe", process.classe === null],
    ["assuntos", assuntos.length === 0],
    ["orgaoJulgador", process.orgaoJulgador === null],
    ["dataAjuizamento", process.dataAjuizamento === null],
    ["movimentos", movimentos.length === 0],
  ];
  process.camposAusentes = checks.filter(([, missing]) => missing).map(([name]) => name);
  return process;
}

/** Tempo mínimo que uma nova requisição precisa para ter chance de concluir; abaixo disso o orçamento é dado como esgotado. */
const MIN_USEFUL_REQUEST_MS = 15_000;

export class DatajudClient {
  constructor(
    private readonly config: LabConfig,
    private readonly fetchImpl?: FetchLike,
  ) {}

  /**
   * O cluster público do CNJ rejeita partições (`es_rejected_execution_exception`) e responde 429/timeout de forma
   * intermitente. Reconsulta com espera exponencial até obter resposta conclusiva, respeitando o orçamento configurado.
   * Falhas definitivas (400/401/403) não são repetidas.
   */
  async searchByNumber(rawNumber: string): Promise<DatajudResult> {
    const numeroProcesso = normalizeCnjNumber(rawNumber);
    this.requireKey();
    const started = Date.now();
    const budget = this.config.datajudTotalBudgetMs;
    const deadlineAt = budget === undefined ? undefined : started + budget;
    return this.withRetries((d) => this.queryOnce(numeroProcesso, d), deadlineAt, started);
  }

  private requireKey(): void {
    if (!this.config.datajudApiKey) {
      throw new LabNotConfiguredError(
        "DATAJUD_API_KEY ausente. A chave pública vigente está em https://datajud-wiki.cnj.jus.br/api-publica/acesso/",
      );
    }
  }

  private async withRetries(run: (deadlineAt: number | undefined) => Promise<DatajudResult>, deadlineAt: number | undefined, started: number): Promise<DatajudResult> {
    const maxExtra = this.config.datajudIncompleteRetries ?? 0;
    const baseDelay = this.config.datajudRetryDelayMs ?? 0;
    const maxRetryAfter = this.config.datajudMaxRetryAfterWaitMs ?? 30_000;
    let best = await run(deadlineAt);
    let extra = 0;
    let totalMs = best.upstream.durationMs;
    let totalAttempts = best.upstream.attempts;
    let retryAfterMs = best.upstream.retryAfterMs ?? null;
    let exhausted = best.upstream.deadlineHit === true;
    while (!isConclusive(best) && extra < maxExtra && isTransient(best) && !exhausted) {
      // Retry-After da fonte vale mais que o backoff próprio; se pede espera longa, a consulta termina e quem agenda espera.
      const asked = retryAfterMs ?? 0;
      if (asked > maxRetryAfter) break;
      const delay = Math.max(baseDelay * 2 ** extra * (0.75 + Math.random() * 0.5), asked);
      // não adianta esperar para começar uma requisição que o orçamento já não deixa concluir
      if (deadlineAt !== undefined && Date.now() + delay + MIN_USEFUL_REQUEST_MS > deadlineAt) {
        exhausted = true;
        break;
      }
      await new Promise((r) => setTimeout(r, delay));
      extra += 1;
      const next = await run(deadlineAt);
      totalMs += next.upstream.durationMs;
      totalAttempts += next.upstream.attempts;
      retryAfterMs = next.upstream.retryAfterMs ?? null;
      if (next.upstream.deadlineHit) exhausted = true;
      best = better(best, next);
    }
    const budget = this.config.datajudTotalBudgetMs;
    return {
      ...best,
      upstream: { ...best.upstream, durationMs: totalMs, attempts: totalAttempts, retryAfterMs, ...(exhausted ? { deadlineHit: true } : {}) },
      reconsultas: extra,
      ...(budget !== undefined ? { orcamento: { esgotado: exhausted, limiteMs: budget, usadoMs: Date.now() - started } } : {}),
    };
  }

  private async queryOnce(numeroProcesso: string, deadlineAt?: number): Promise<DatajudResult> {
    const upstream = await postJson({
      url: this.config.datajudUrl,
      headers: { authorization: `APIKey ${this.config.datajudApiKey}` },
      payload: { query: { match: { numeroProcesso } }, size: 10 },
      timeoutMs: this.config.datajudTimeoutMs,
      maxRetries: this.config.maxRetries,
      fetchImpl: this.fetchImpl,
      deadlineAt,
      maxRetryAfterWaitMs: this.config.datajudMaxRetryAfterWaitMs,
      discardRawOnSuccess: true,
    });
    const hits = (upstream.body as { hits?: { total?: { value?: number }; hits?: unknown[] } } | undefined)?.hits;
    return {
      source: "datajud",
      query: { numeroProcesso },
      upstream,
      total: upstream.failure ? null : (hits?.total?.value ?? null),
      processos: upstream.failure ? [] : (hits?.hits ?? []).map(normalizeDatajudHit),
      parcial: upstream.failure ? null : detectPartial(upstream.body),
      raw: upstream.body ?? upstream.rawText,
    };
  }
}
