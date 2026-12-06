export type Upstream = {
  httpStatus: number | null;
  durationMs: number;
  attempts: number;
  rawText: string;
  failure?: { code: string; message: string };
  rateLimit?: { limit: number | null; remaining: number | null };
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
  dataHoraUltimaAtualizacao: string | null;
  movimentos: { data: string | null; codigo: number | null; descricao: string | null }[];
  camposAusentes: string[];
};

export type DatajudResponse = {
  source: "datajud";
  query: { numeroProcesso: string };
  upstream: Upstream;
  total: number | null;
  processos: DatajudProcess[];
  parcial: { shardsTotal: number; shardsFalhos: number; timedOut: boolean } | null;
  raw: unknown;
};

export type Decision = {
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

export type JurisprudenciaResponse = {
  source: "tjdft-jurisprudencia";
  upstream: Upstream;
  total: number | null;
  pagina: number;
  tamanho: number;
  decisoes: Decision[];
  raw: unknown;
};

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

export type DjenResponse = {
  source: "djen";
  upstream: Upstream;
  total: number | null;
  totalTruncado: boolean;
  pagina: number;
  itensPorPagina: number;
  foraDoEscopo: number;
  comunicacoes: DjenCommunication[];
  raw: unknown;
};

/** Erro do próprio Orion (sessão, CSRF, laboratório desligado, validação), distinto do erro da fonte. */
export type OrionError = { status: number; code: string; message: string };

export type LabState<T> =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "orion-error"; error: OrionError }
  | { kind: "done"; data: T };
