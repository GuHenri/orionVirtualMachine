export type SourceId = "djen" | "datajud" | "jurisprudencia";
export type CoverageStatus = "ok" | "sem-dados" | "parcial" | "erro" | "timeout";

export type Coverage = {
  status: CoverageStatus;
  httpStatus: number | null;
  durationMs: number | null;
  attempts: number | null;
  mensagem: string;
  tentativaAnterior?: string;
};

export type Sourced<T> = { valor: T; fonte: SourceId } | null;

export type ProcessRow = {
  numero: string;
  mascara: string;
  classe: Sourced<string>;
  orgaoJulgador: Sourced<string>;
  graus: string[];
  ultimaPublicacao: { data: string | null; tipo: string | null } | null;
  contagens: { publicacoes: number; movimentacoes: number; decisoes: number };
  cobertura: Record<SourceId, Coverage>;
};

export type Overview = {
  geradoEm: string | null;
  consulta: { oab: string | null; uf: string | null; nomeAdvogado: string | null };
  comunicacoesNaFonte: number | null;
  comunicacoesColetadas: number;
  processos: number;
  movimentacoes: number;
  decisoes: number;
  integracoes: Record<SourceId, { consultas: number; ok: number; semDados: number; parcial: number; erro: number; timeout: number }>;
};

export type Dataset = { overview: Overview; processos: ProcessRow[] };

export type DatajudProcess = {
  id: string | null;
  grau: string | null;
  tribunal: string | null;
  classe: string | null;
  assuntos: string[];
  orgaoJulgador: string | null;
  dataAjuizamento: string | null;
  dataHoraUltimaAtualizacao: string | null;
  nivelSigilo: number | null;
  sistema: string | null;
  formato: string | null;
};

export type Movement = { grau: string | null; data: string | null; codigo: number | null; descricao: string | null };

export type Publication = {
  id: number | null;
  numeroProcesso: string | null;
  dataDisponibilizacao: string | null;
  tipoComunicacao: string | null;
  tipoDocumento: string | null;
  meio: string | null;
  orgao: string | null;
  classe: string | null;
  texto: string | null;
  link: string | null;
  destinatarios: { nome: string | null; polo: string | null }[];
  advogados: { nome: string | null; oab: string | null; uf: string | null }[];
};

export type Decision = {
  uuid: string | null;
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
};

export type ProcessDetail = {
  numero: string;
  mascara: string;
  cobertura: Record<SourceId, Coverage>;
  datajud: { processos: DatajudProcess[] };
  movimentacoes: Movement[];
  publicacoes: Publication[];
  decisoes: Decision[];
  raw: { djen: unknown[]; datajud: unknown; jurisprudencia: unknown };
};

export const SOURCE_LABEL: Record<SourceId, string> = {
  djen: "DJEN",
  datajud: "DataJud",
  jurisprudencia: "Jurisprudência TJDFT",
};
