import { z } from "zod";
import { postJson, type FetchLike, type UpstreamResult } from "./upstream-http";
import type { LabConfig } from "./lab.config";
import { LabInputError } from "./datajud.client";

/** Máximo aceito pela fonte (HTTP 400: "O tamanho máximo permitido é de 40 documentos"). */
export const JURIS_MAX_PAGE_SIZE = 40;

const FILTER_FIELDS = {
  relator: "nomeRelator",
  orgaoJulgador: "descricaoOrgaoJulgador",
  processo: "processo",
  dataJulgamento: "dataJulgamento",
  dataPublicacao: "dataPublicacao",
} as const;
type FilterKey = keyof typeof FILTER_FIELDS;
const FILTER_KEYS = Object.keys(FILTER_FIELDS) as FilterKey[];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use AAAA-MM-DD");
const optionalText = z.string().trim().max(200).optional();

export const jurisprudenciaRequestSchema = z.object({
  query: z.string().trim().max(500).default(""),
  relator: optionalText,
  orgaoJulgador: optionalText,
  processo: optionalText,
  dataJulgamento: isoDate.optional().or(z.literal("")),
  dataPublicacao: isoDate.optional().or(z.literal("")),
  pagina: z.coerce.number().int().min(0).max(10_000).default(0),
  tamanho: z.coerce.number().int().min(1).max(JURIS_MAX_PAGE_SIZE).default(10),
});
export type JurisprudenciaRequest = z.infer<typeof jurisprudenciaRequestSchema>;

export type JurisprudenciaDecision = {
  uuid: string | null;
  processo: string | null;
  base: string | null;
  subbase: string | null;
  ementa: string | null;
  decisao: string | null;
  relator: string | null;
  orgaoJulgador: string | null;
  dataJulgamento: string | null;
  dataPublicacao: string | null;
  possuiInteiroTeor: boolean | null;
  inteiroTeor: string | null;
  segredoJustica: boolean | null;
  raw: unknown;
};

export type JurisprudenciaResult = {
  source: "tjdft-jurisprudencia";
  upstream: UpstreamResult;
  total: number | null;
  pagina: number;
  tamanho: number;
  decisoes: JurisprudenciaDecision[];
  raw: unknown;
};

function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}
function bool(v: unknown): boolean | null {
  return typeof v === "boolean" ? v : null;
}

export function normalizeDecision(r: Record<string, unknown>): JurisprudenciaDecision {
  return {
    uuid: str(r.uuid),
    processo: str(r.processo),
    base: str(r.base),
    subbase: str(r.subbase),
    ementa: str(r.ementa),
    decisao: str(r.decisao),
    relator: str(r.nomeRelator),
    orgaoJulgador: str(r.descricaoOrgaoJulgador),
    dataJulgamento: str(r.dataJulgamento),
    dataPublicacao: str(r.dataPublicacao),
    possuiInteiroTeor: bool(r.possuiInteiroTeor),
    // A listagem pode sinalizar possuiInteiroTeor sem entregar o texto; só expõe o que veio.
    inteiroTeor: str(r.inteiroTeor),
    segredoJustica: bool(r.segredoJustica),
    raw: r,
  };
}

export function buildJurisprudenciaPayload(req: JurisprudenciaRequest) {
  const termosAcessorios = FILTER_KEYS.map((key) => ({ campo: FILTER_FIELDS[key], valor: req[key] })).filter(
    (t): t is { campo: (typeof FILTER_FIELDS)[FilterKey]; valor: string } => typeof t.valor === "string" && t.valor !== "",
  );
  return {
    query: req.query,
    ...(termosAcessorios.length ? { termosAcessorios } : {}),
    pagina: req.pagina,
    tamanho: req.tamanho,
  };
}

export class JurisprudenciaClient {
  constructor(
    private readonly config: LabConfig,
    private readonly fetchImpl?: FetchLike,
  ) {}

  async search(input: unknown): Promise<JurisprudenciaResult> {
    const parsed = jurisprudenciaRequestSchema.safeParse(input ?? {});
    if (!parsed.success) {
      throw new LabInputError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    }
    const req = parsed.data;
    if (!req.query && !FILTER_KEYS.some((k) => Boolean(req[k]))) {
      throw new LabInputError("Informe palavras-chave ou ao menos um filtro.");
    }
    const upstream = await postJson({
      url: this.config.jurisprudenciaUrl,
      headers: {},
      payload: buildJurisprudenciaPayload(req),
      timeoutMs: this.config.jurisprudenciaTimeoutMs,
      maxRetries: this.config.maxRetries,
      fetchImpl: this.fetchImpl,
    });
    const body = upstream.body as { hits?: { value?: number }; registros?: Record<string, unknown>[] } | undefined;
    return {
      source: "tjdft-jurisprudencia",
      upstream,
      total: upstream.failure ? null : (body?.hits?.value ?? null),
      pagina: req.pagina,
      tamanho: req.tamanho,
      decisoes: upstream.failure ? [] : (body?.registros ?? []).map(normalizeDecision),
      raw: upstream.body ?? upstream.rawText,
    };
  }
}
