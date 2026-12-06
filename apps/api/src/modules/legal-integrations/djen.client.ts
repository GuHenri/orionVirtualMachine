import { z } from "zod";
import { requestJson, type FetchLike, type UpstreamFailure, type UpstreamResult } from "./upstream-http";
import type { LabConfig } from "./lab.config";
import { LabInputError, normalizeCnjNumber } from "./datajud.client";
import { createHash } from "node:crypto";

/** O laboratório só consulta o TJDFT (sigla enviada à fonte e conferida na resposta). */
export const DJEN_TRIBUNAL = "TJDFT";
/** Valores aceitos pela fonte são 5 e 100; usa o mínimo (minimização de dados pessoais). */
export const DJEN_PAGE_SIZE = 5;
/** Limite documentado para buscas por OAB/nome. */
export const DJEN_COUNT_CAP = 10_000;

export const djenRequestSchema = z
  .object({
    numeroOab: z
      .string()
      .trim()
      .regex(/^\d{1,7}[A-Za-z]?$/, "OAB deve ter até 7 dígitos (sufixo de letra opcional)")
      .optional()
      .or(z.literal("")),
    ufOab: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, "UF deve ter 2 letras")
      .optional()
      .or(z.literal("")),
    nomeAdvogado: z.string().trim().min(5, "Informe ao menos 5 caracteres do nome").max(100).optional().or(z.literal("")),
    pagina: z.coerce.number().int().min(1).max(200).default(1),
    /** Filtros confirmados no OpenAPI da fonte (https://comunicaapi.pje.jus.br/swagger/djen.yml, v1.0.4). */
    numeroProcesso: z.string().trim().optional().or(z.literal("")),
    dataInicio: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inicial deve ser yyyy-mm-dd").optional().or(z.literal("")),
    dataFim: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Data final deve ser yyyy-mm-dd").optional().or(z.literal("")),
    /** "D" = Diário Eletrônico, "E" = Edital. */
    meio: z.enum(["D", "E"]).optional(),
  })
  .superRefine((v, ctx) => {
    const hasOab = Boolean(v.numeroOab && v.ufOab);
    if (!hasOab && !v.nomeAdvogado && !v.numeroProcesso) {
      ctx.addIssue({ code: "custom", message: "Informe OAB com UF, o nome do advogado ou o número do processo." });
    }
    if (Boolean(v.numeroOab) !== Boolean(v.ufOab)) {
      ctx.addIssue({ code: "custom", message: "OAB e UF devem ser informados juntos." });
    }
    if (v.dataInicio && v.dataFim && v.dataFim < v.dataInicio) {
      ctx.addIssue({ code: "custom", message: "Data final não pode ser anterior à inicial." });
    }
  });
export type DjenRequest = z.infer<typeof djenRequestSchema>;

export type DjenCommunication = {
  id: number | null;
  numeroProcesso: string | null;
  numeroProcessoMascara: string | null;
  dataDisponibilizacao: string | null;
  tribunal: string | null;
  tipoComunicacao: string | null;
  tipoDocumento: string | null;
  meio: string | null;
  orgao: string | null;
  classe: string | null;
  texto: string | null;
  link: string | null;
  destinatarios: { nome: string | null; polo: string | null }[];
  advogados: { nome: string | null; oab: string | null; uf: string | null }[];
  raw: unknown;
};

export type DjenResult = {
  source: "djen";
  upstream: UpstreamResult;
  /** `count` da fonte: na prática é o total da busca, truncado em 10.000 (o Swagger descreve como quantidade retornada). */
  total: number | null;
  totalTruncado: boolean;
  pagina: number;
  itensPorPagina: number;
  foraDoEscopo: number;
  comunicacoes: DjenCommunication[];
  raw: unknown;
};

export type DjenCollectOptions = {
  /** A fonte só aceita 5 ou 100. Padrão 5 (mínimo, minimização de dados); 100 reduz as requisições em 20x. */
  itensPorPagina?: 5 | 100;
  /** Máximo de páginas por coleta (padrão 10, teto 200). */
  maxPaginas?: number;
  /** Pausa entre páginas, em ms (padrão 1500). */
  pausaMs?: number;
};

export type DjenCaderno = {
  data: string | null;
  meio: "D" | "E";
  status: string | null;
  versao: string | null;
  totalComunicacoes: number | null;
  numeroArquivos: number | null;
  tamanhoBytes: number | null;
  hash: string | null;
  /** URL temporária assinada (5 min): não registrar em logs. */
  url: string | null;
};

export type DjenCollection = {
  source: "djen";
  total: number | null;
  totalTruncado: boolean;
  coletadas: number;
  paginasConsultadas: number;
  itensPorPagina: number;
  /** true somente se todas as páginas foram lidas sem falha e o total não foi truncado pela fonte. */
  completa: boolean;
  motivoParada: "completo" | "limite-de-paginas" | "limite-de-taxa" | "falha";
  /** Onde retomar quando a coleta parou por limite (de páginas ou de taxa); null se completa ou em falha. */
  proximaPagina: number | null;
  falha: UpstreamFailure | null;
  comunicacoes: DjenCommunication[];
  paginas: DjenResult[];
};

function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}
function num(v: unknown): number | null {
  return typeof v === "number" ? v : null;
}

export function normalizeCommunication(r: Record<string, unknown>): DjenCommunication {
  const destinatarios = (Array.isArray(r.destinatarios) ? (r.destinatarios as Record<string, unknown>[]) : []).map((d) => ({
    nome: str(d?.nome),
    polo: str(d?.polo),
  }));
  const seen = new Set<string>();
  const advogados: DjenCommunication["advogados"] = [];
  for (const link of Array.isArray(r.destinatarioadvogados) ? (r.destinatarioadvogados as Record<string, unknown>[]) : []) {
    const a = (link?.advogado ?? {}) as Record<string, unknown>;
    const adv = { nome: str(a.nome), oab: str(a.numero_oab), uf: str(a.uf_oab) };
    const key = `${adv.oab}/${adv.uf}/${adv.nome}`;
    if (!seen.has(key)) {
      seen.add(key);
      advogados.push(adv);
    }
  }
  return {
    id: num(r.id),
    numeroProcesso: str(r.numero_processo),
    numeroProcessoMascara: str(r.numeroprocessocommascara),
    dataDisponibilizacao: str(r.data_disponibilizacao) ?? str(r.datadisponibilizacao),
    tribunal: str(r.siglaTribunal),
    tipoComunicacao: str(r.tipoComunicacao),
    tipoDocumento: str(r.tipoDocumento),
    meio: str(r.meiocompleto) ?? str(r.meio),
    orgao: str(r.nomeOrgao),
    classe: str(r.nomeClasse),
    texto: str(r.texto),
    link: str(r.link),
    destinatarios,
    advogados,
    raw: r,
  };
}

export class DjenClient {
  constructor(
    private readonly config: LabConfig,
    private readonly fetchImpl?: FetchLike,
  ) {}

  async search(input: unknown): Promise<DjenResult> {
    return this.fetchPage(this.parse(input), DJEN_PAGE_SIZE);
  }

  /**
   * Coleta várias páginas de uma busca por OAB/nome, em série e com pausa entre páginas (a fonte limita ~20
   * requisições por janela e pede 1 min após 429). Para na primeira falha, sem insistir, e informa o motivo:
   * uma coleta interrompida nunca é apresentada como completa. Deduplica por id da comunicação.
   */
  async collect(input: unknown, opts: DjenCollectOptions = {}): Promise<DjenCollection> {
    const base = this.parse(input);
    const size = opts.itensPorPagina ?? DJEN_PAGE_SIZE;
    const maxPages = Math.max(1, Math.min(opts.maxPaginas ?? 10, 200));
    const delay = opts.pausaMs ?? 1500;
    const paginas: DjenResult[] = [];
    const seen = new Set<number>();
    const comunicacoes: DjenCommunication[] = [];
    let motivo: DjenCollection["motivoParada"] = "limite-de-paginas";
    let proximaPagina: number | null = null;
    for (let pagina = base.pagina; pagina < base.pagina + maxPages; pagina += 1) {
      if (paginas.length > 0) await new Promise((r) => setTimeout(r, delay));
      const page = await this.fetchPage({ ...base, pagina }, size);
      paginas.push(page);
      if (page.upstream.failure) {
        motivo = "falha";
        break;
      }
      for (const c of page.comunicacoes) {
        if (c.id !== null && seen.has(c.id)) continue;
        if (c.id !== null) seen.add(c.id);
        comunicacoes.push(c);
      }
      const total = page.total ?? 0;
      if (page.comunicacoes.length === 0 || pagina * size >= total) {
        motivo = "completo";
        break;
      }
      // A fonte informa a janela de requisições; parar antes de esgotá-la evita o 429 e permite retomar da próxima página.
      const restante = page.upstream.rateLimit?.remaining;
      if (restante !== null && restante !== undefined && restante <= 1) {
        motivo = "limite-de-taxa";
        proximaPagina = pagina + 1;
        break;
      }
    }
    const last = paginas[paginas.length - 1];
    const total = paginas.find((p) => p.total !== null)?.total ?? null;
    return {
      source: "djen",
      total,
      totalTruncado: paginas.some((p) => p.totalTruncado),
      coletadas: comunicacoes.length,
      paginasConsultadas: paginas.length,
      itensPorPagina: size,
      // Truncamento da fonte em 10.000 impede afirmar que a coleta cobre tudo, mesmo ao fim das páginas.
      completa: motivo === "completo" && !paginas.some((p) => p.totalTruncado),
      motivoParada: motivo,
      proximaPagina: motivo === "limite-de-paginas" ? (paginas.at(-1)?.pagina ?? 0) + 1 : proximaPagina,
      falha: last?.upstream.failure ?? null,
      comunicacoes,
      paginas,
    };
  }

  private apiBase(): string {
    return this.config.djenUrl.replace(/\/comunicacao\/?$/, "");
  }

  /** Data do último envio do TJDFT ao DJEN (`dd/mm/aaaa`), útil para saber se os dados estão atualizados. Não consome a janela de taxa. */
  async ultimoEnvio(): Promise<{ upstream: UpstreamResult; dataUltimoEnvio: string | null }> {
    const upstream = await requestJson({
      method: "GET",
      url: `${this.apiBase()}/comunicacao/tribunal`,
      headers: {},
      timeoutMs: this.config.djenTimeoutMs,
      maxRetries: 0,
      fetchImpl: this.fetchImpl,
    });
    const ufs = Array.isArray(upstream.body) ? (upstream.body as { instituicoes?: { sigla?: string; dataUltimoEnvio?: string }[] }[]) : [];
    const inst = ufs.flatMap((u) => u.instituicoes ?? []).find((i) => i.sigla === DJEN_TRIBUNAL);
    return { upstream, dataUltimoEnvio: upstream.failure ? null : (inst?.dataUltimoEnvio ?? null) };
  }

  /**
   * Metadados do caderno diário (todas as comunicações do TJDFT na data), conforme o OpenAPI da fonte: status do
   * processamento, total, hash SHA-256 e URL temporária (5 min). Só `status === "Processado"` pode ser baixado.
   */
  async cadernoInfo(data: string, meio: "D" | "E"): Promise<{ upstream: UpstreamResult; caderno: DjenCaderno | null }> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new LabInputError("Data do caderno deve ser yyyy-mm-dd.");
    const upstream = await requestJson({
      method: "GET",
      url: `${this.apiBase()}/caderno/${DJEN_TRIBUNAL}/${data}/${meio}`,
      headers: {},
      timeoutMs: this.config.djenTimeoutMs,
      maxRetries: 0,
      fetchImpl: this.fetchImpl,
    });
    const b = upstream.body as Record<string, unknown> | undefined;
    if (upstream.failure || !b) return { upstream, caderno: null };
    return {
      upstream,
      caderno: {
        data: str(b.data),
        meio: b.meio === "E" ? "E" : "D",
        status: str(b.status),
        versao: str(b.versao) ?? (typeof b.versao === "number" ? String(b.versao) : null),
        totalComunicacoes: num(b.total_comunicacoes),
        numeroArquivos: num(b.numero_paginas),
        tamanhoBytes: num(b.tamanho_bytes),
        hash: str(b.hash),
        url: str(b.url),
      },
    };
  }

  /**
   * Baixa o pacote compactado do caderno e confere tamanho e SHA-256 informados pela fonte. Devolve os bytes sem
   * interpretá-los (contêm dados pessoais de terceiros: não persistir sem decisão de LGPD). Falha se não bater.
   */
  async baixarCaderno(caderno: DjenCaderno): Promise<{ bytes: Uint8Array; sha256: string }> {
    if (caderno.status !== "Processado" || !caderno.url || !caderno.hash) {
      throw new LabInputError("Caderno ainda não está processado ou sem URL de download.");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.djenTimeoutMs * 4);
    try {
      const res = await (this.fetchImpl ?? fetch)(caderno.url, { signal: controller.signal });
      if (!res.ok) throw new LabInputError(`Download do caderno falhou (HTTP ${res.status}).`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      if (caderno.tamanhoBytes !== null && bytes.length !== caderno.tamanhoBytes) {
        throw new LabInputError("Tamanho do caderno diverge do informado pela fonte.");
      }
      if (sha256 !== caderno.hash) throw new LabInputError("SHA-256 do caderno diverge do informado pela fonte.");
      return { bytes, sha256 };
    } finally {
      clearTimeout(timer);
    }
  }

  private parse(input: unknown): DjenRequest {
    const parsed = djenRequestSchema.safeParse(input ?? {});
    if (!parsed.success) {
      throw new LabInputError(parsed.error.issues.map((i) => i.message).join("; "));
    }
    return parsed.data;
  }

  private async fetchPage(req: DjenRequest, itensPorPagina: number): Promise<DjenResult> {
    const query: Record<string, string | number> = {
      siglaTribunal: DJEN_TRIBUNAL,
      pagina: req.pagina,
      itensPorPagina,
    };
    if (req.numeroOab && req.ufOab) {
      query.numeroOab = req.numeroOab;
      query.ufOab = req.ufOab;
    }
    if (req.nomeAdvogado) query.nomeAdvogado = req.nomeAdvogado;
    if (req.numeroProcesso) query.numeroProcesso = normalizeCnjNumber(req.numeroProcesso);
    if (req.dataInicio) query.dataDisponibilizacaoInicio = req.dataInicio;
    if (req.dataFim) query.dataDisponibilizacaoFim = req.dataFim;
    if (req.meio) query.meio = req.meio;

    const upstream = await requestJson({
      method: "GET",
      url: this.config.djenUrl,
      query,
      headers: {},
      timeoutMs: this.config.djenTimeoutMs,
      // A fonte orienta aguardar 1 minuto após 429: não insistir automaticamente.
      maxRetries: 0,
      fetchImpl: this.fetchImpl,
    });
    const body = upstream.body as { count?: number; items?: Record<string, unknown>[] } | undefined;
    const all = upstream.failure ? [] : (body?.items ?? []).map(normalizeCommunication);
    const comunicacoes = all.filter((c) => c.tribunal === null || c.tribunal === DJEN_TRIBUNAL);
    return {
      source: "djen",
      upstream,
      total: upstream.failure ? null : (body?.count ?? null),
      totalTruncado: !upstream.failure && (body?.count ?? 0) >= DJEN_COUNT_CAP,
      pagina: req.pagina,
      itensPorPagina,
      foraDoEscopo: all.length - comunicacoes.length,
      comunicacoes,
      raw: upstream.body ?? upstream.rawText,
    };
  }
}
