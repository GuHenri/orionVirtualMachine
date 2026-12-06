import type {
  AnalysisConfidentiality,
  AnalysisContextSelection,
  AnalysisInput,
  ProcessPole,
  RegisteredDeadline,
} from "@juridico-ia/contracts";
import { inputChars } from "./inputs";

/**
 * Montagem automática do contexto da análise com o que o Orion JÁ tem (sem consultar nenhuma fonte externa):
 * snapshot do DataJud guardado pela coleta, Vínculos de Representação ativos e prazos registrados.
 * Pura e determinística: o mesmo dado produz o mesmo insumo (e o mesmo hash), o que permite reaproveitar análises.
 * O teor de publicações não é guardado pelo Orion (ADR 013); só entra quando vem no pedido.
 */

/** Movimento como o snapshot do DataJud guarda (subconjunto estrutural; sem dependência do cliente HTTP). */
export type SnapshotMovement = {
  data: string | null;
  codigo: number | null;
  descricao: string | null;
  complementos?: { descricao: string | null; valor: number | string | null; nome: string | null }[];
};
export type SnapshotProcess = {
  grau: string | null;
  classe: string | null;
  assuntos: string[];
  orgaoJulgador: string | null;
  movimentos: SnapshotMovement[];
  restritoPorSigilo?: boolean;
};

export type OrionProcessData = {
  processNumber: string;
  confidentiality: AnalysisConfidentiality;
  datajudQuality: AnalysisContextSelection["datajud"];
  snapshot: SnapshotProcess[] | null;
  /** Polos dos Vínculos de Representação ATIVOS do escritório neste processo. */
  representationPoles: ProcessPole[];
  /** Prazos registrados (mais recentes primeiro); descartados e cancelados já ficam de fora. */
  deadlines: RegisteredDeadline[];
  publications: AnalysisInput["publications"];
};

export type ContextLimits = {
  /** Teto de caracteres do insumo (mesmo de `AI_ANALYSIS_MAX_INPUT_CHARS`). */
  maxInputChars: number;
  /** Máximo de movimentações enviadas (as mais recentes; a primeira do processo é sempre mantida). */
  maxMovements: number;
};

export const DEFAULT_CONTEXT_MOVEMENTS = 40;
const MAX_REGISTERED_DEADLINES = 10;
const MAX_DESCRIPTION = 500;

/**
 * Movimentações de mero expediente: não mudam a situação do processo e só gastam cota (e repetem a publicação).
 * Lista conservadora por descrição TPU; "decorrido prazo", decisões, juntadas de peças e audiências continuam.
 */
const ROUTINE = [
  /^conclus(os|ao|ão)/,
  /^(remetidos|recebidos) os autos/,
  /^(expedicao|expedição) de (certidao|certidão|documento|intimacao|intimação|notificacao|notificação)/,
  /^(publicado|disponibilizado)/,
  /^(juntada de )?(certidao|certidão)\b/,
  /^ato ordinat/,
  /^mero expediente/,
  /^confirmada a (intimacao|intimação) eletr/,
  /^decorrido prazo (de|do) (ministerio|ministério|oficial)/,
];

function isRoutine(description: string): boolean {
  const d = description.trim().toLowerCase();
  return ROUTINE.some((re) => re.test(d));
}

function civil(value: string | null): string | null {
  const m = value ? /^(\d{4}-\d{2}-\d{2})/.exec(value) : null;
  return m ? m[1]! : null;
}

/** "Juntada de Petição (tipo: Contestação)": o complemento tabelado diz o que foi juntado. */
function describe(m: SnapshotMovement): string | null {
  const base = m.descricao?.trim();
  if (!base) return null;
  const extras = (m.complementos ?? [])
    .map((c) => (c.nome ?? (typeof c.valor === "string" ? c.valor : null))?.trim())
    .filter((v): v is string => Boolean(v) && !base.toLowerCase().includes(v!.toLowerCase()));
  const full = extras.length ? `${base} (${[...new Set(extras)].join("; ")})` : base;
  return full.slice(0, MAX_DESCRIPTION);
}

const COVERAGE: Record<AnalysisContextSelection["datajud"], AnalysisInput["coverage"]["datajud"]> = {
  CONCLUSIVE: "ok",
  PARTIAL: "parcial",
  NOT_FOUND: "sem-dados",
  NONE: undefined,
};

export function buildOrionAnalysisInput(data: OrionProcessData, limits: ContextLimits): { input: AnalysisInput; selection: AnalysisContextSelection } {
  // Registros sob sigilo guardam só metadados públicos: nada deles entra (o preflight bloqueia o processo de qualquer forma).
  const processes = (data.snapshot ?? []).filter((p) => !p.restritoPorSigilo);
  const main = processes[0];

  // Todas as instâncias, sem repetir o mesmo movimento, do mais antigo ao mais recente.
  const seen = new Set<string>();
  const all: { date: string; description: string }[] = [];
  for (const p of processes) {
    for (const m of p.movimentos) {
      const date = civil(m.data);
      const description = describe(m);
      if (!date || !description) continue;
      const key = `${date}|${m.codigo ?? ""}|${description.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push({ date, description });
    }
  }
  all.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.description < b.description ? -1 : a.description > b.description ? 1 : 0));

  const relevant = all.filter((m) => !isRoutine(m.description));
  const routine = all.length - relevant.length;

  // Mais recentes primeiro até o limite de quantidade; a primeira movimentação (ajuizamento/distribuição) dá o início.
  let chosen = relevant.slice(-limits.maxMovements);
  if (relevant.length > limits.maxMovements && limits.maxMovements > 1) chosen = [relevant[0]!, ...relevant.slice(-(limits.maxMovements - 1))];

  const representedPole = new Set(data.representationPoles).size === 1 ? data.representationPoles[0] : undefined;
  const polo: AnalysisContextSelection["polo"] = data.representationPoles.length === 0 ? "NAO_DECLARADO" : representedPole ? "DECLARADO" : "CONFLITANTE";

  const processContext = main
    ? {
        ...(main.classe ? { classe: main.classe.slice(0, 200) } : {}),
        ...(main.assuntos.length ? { assuntos: main.assuntos.filter(Boolean).slice(0, 10).map((a) => a.slice(0, 200)) } : {}),
        ...(main.orgaoJulgador ? { orgaoJulgador: main.orgaoJulgador.slice(0, 200) } : {}),
      }
    : undefined;
  const registeredDeadlines = data.deadlines.slice(0, MAX_REGISTERED_DEADLINES);

  // refId estável (data + ordem no dia): o mesmo snapshot gera o mesmo insumo e o mesmo hash.
  const toMovements = (list: typeof chosen) => {
    const perDay = new Map<string, number>();
    return list.map((m) => {
      const n = (perDay.get(m.date) ?? 0) + 1;
      perDay.set(m.date, n);
      return { refId: `mov-${m.date.replace(/-/g, "")}-${n}`, date: m.date, description: m.description };
    });
  };
  const build = (list: typeof chosen): AnalysisInput => ({
    processNumber: data.processNumber,
    confidentiality: data.confidentiality,
    coverage: { ...(COVERAGE[data.datajudQuality] ? { datajud: COVERAGE[data.datajudQuality] } : {}), ...(data.publications.length ? { djen: "ok" as const } : {}) },
    publications: data.publications,
    movements: toMovements(list),
    decisions: [],
    ...(representedPole ? { representedPole } : {}),
    ...(processContext && Object.keys(processContext).length ? { processContext } : {}),
    ...(registeredDeadlines.length ? { registeredDeadlines } : {}),
  });

  // Teto de caracteres: descarta as movimentações mais antigas (mantendo a primeira) até caber. Publicações ficam inteiras.
  let input = build(chosen);
  while (inputChars(input) > limits.maxInputChars && chosen.length > 1) {
    chosen = [chosen[0]!, ...chosen.slice(2)];
    input = build(chosen);
  }

  return {
    input,
    selection: {
      datajud: data.datajudQuality,
      movimentacoes: { disponiveis: all.length, enviadas: input.movements.length, meroExpediente: routine, foraDoLimite: relevant.length - input.movements.length },
      publicacoes: data.publications.length,
      prazosRegistrados: registeredDeadlines.length,
      polo,
      caracteres: inputChars(input),
    },
  };
}
