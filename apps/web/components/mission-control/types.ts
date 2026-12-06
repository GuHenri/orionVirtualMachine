import type { Coverage, SourceId } from "../legal-explorer/types";

/** Espelha `Mission` do backend (apps/api/.../mission-control.ts). Campos `null` = ainda não existem no Orion. */
export type Mission = {
  id: string;
  comunicacaoId: number | null;
  categoria: "Publicações";
  tipo: string;
  titulo: string;
  numeroProcesso: string;
  mascara: string;
  classe: string | null;
  orgao: string | null;
  tipoComunicacao: string | null;
  dataDisponibilizacao: string | null;
  partes: { nome: string | null; polo: string | null }[];
  advogados: { nome: string | null; oab: string | null; uf: string | null }[];
  fonte: { rotulo: string; data: string | null };
  cobertura: Record<SourceId, Coverage>;
  contagens: { movimentacoes: number; decisoes: number };
  prioridade: null;
  prazo: null;
  responsavel: null;
  impacto: null;
  confianca: null;
};

export type MissionsResponse = {
  sessao: { nome: string | null; escritorio: string | null; perfil: string | null };
  geradoEm: string | null;
  origem: "evidencias-coletadas";
  missoes: Mission[];
};

/** Categorias do filtro do design. Só "Publicações" tem fonte conectada nesta etapa. */
export const FILTERS = ["Todas", "Prazos", "Publicações", "Documentos", "Decisões"] as const;
export type Filter = (typeof FILTERS)[number];

export type CalendarEvent = { iso: string; label: string; missionId: string };
export type CalendarMode = "proximos" | "ultimos";
