import type { DjenCommunication, DjenResult } from "./djen.client";
import { buildDataset, type Coverage, type CrossFile, type SourceId } from "./evidence-explorer";

/**
 * Mission Control (fase de leitura): cada publicação do DJEN já coletada vira uma "missão".
 * Só entram campos que as fontes realmente entregam. Prioridade, prazo, responsável, impacto e
 * confiança ainda não existem no Orion (cálculo de prazos e workflow estão fora desta etapa) e
 * seguem como `null`, de forma explícita, para a interface não inventar valores.
 */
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

export type MissionsPayload = {
  geradoEm: string | null;
  origem: "evidencias-coletadas";
  missoes: Mission[];
};

function zeroPad(n: number): string {
  return String(n).padStart(2, "0");
}

export function buildMissions(cross: CrossFile, djenPages: DjenResult[]): MissionsPayload {
  const rows = new Map(buildDataset(cross, djenPages).processos.map((r) => [r.numero, r]));

  const comms: DjenCommunication[] = djenPages.flatMap((p) => p.comunicacoes).filter((c) => Boolean(c.numeroProcesso));
  const ordered = [...comms].sort((a, b) => (b.dataDisponibilizacao ?? "").localeCompare(a.dataDisponibilizacao ?? ""));

  const missoes = ordered.map((c, i): Mission => {
    const row = rows.get(c.numeroProcesso as string);
    const classe = row?.classe?.valor ?? c.classe;
    const tipoComunicacao = c.tipoComunicacao;
    return {
      id: zeroPad(i + 1),
      comunicacaoId: c.id,
      categoria: "Publicações",
      tipo: "Publicação do DJEN",
      titulo: `${tipoComunicacao ?? "Comunicação"} — ${classe ?? "classe não informada"}`,
      numeroProcesso: c.numeroProcesso as string,
      mascara: c.numeroProcessoMascara ?? row?.mascara ?? (c.numeroProcesso as string),
      classe: classe ?? null,
      orgao: row?.orgaoJulgador?.valor ?? c.orgao,
      tipoComunicacao,
      dataDisponibilizacao: c.dataDisponibilizacao,
      partes: c.destinatarios,
      advogados: c.advogados,
      fonte: { rotulo: "DJEN · TJDFT", data: c.dataDisponibilizacao },
      cobertura: row?.cobertura ?? {
        djen: { status: "ok", httpStatus: null, durationMs: null, attempts: null, mensagem: "Dados retornados pela fonte." },
        datajud: { status: "sem-dados", httpStatus: null, durationMs: null, attempts: null, mensagem: "Processo não consultado no DataJud." },
        jurisprudencia: { status: "sem-dados", httpStatus: null, durationMs: null, attempts: null, mensagem: "Processo não consultado na jurisprudência." },
      },
      contagens: { movimentacoes: row?.contagens.movimentacoes ?? 0, decisoes: row?.contagens.decisoes ?? 0 },
      prioridade: null,
      prazo: null,
      responsavel: null,
      impacto: null,
      confianca: null,
    };
  });

  return { geradoEm: cross.geradoEm ?? null, origem: "evidencias-coletadas", missoes };
}
