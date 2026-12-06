/**
 * Cobertura de campos de um snapshot persistido (`tracked_processes.snapshot`: ARRAY de processos).
 * Usada pelo script de validacao controlada. Privacidade: devolve SOMENTE nomes de campos e contagens; nunca valores,
 * numeros de processo, nomes de orgao, partes ou textos.
 */
export type FieldFill = "preenchido" | "vazio" | "ausente";

export type ProcessCoverage = {
  campos: Record<string, FieldFill>;
  movimentos: number;
  /** Quantos movimentos preenchem cada campo (ex.: "complementos": 12). */
  movimentosPorCampo: Record<string, number>;
  /** Subcampos preenchidos (contagem de elementos), ex.: "movimentos.complementos.codigo": 12. */
  subcampos: Record<string, number>;
  restritoPorSigilo: boolean | null;
};
export type SnapshotCoverage = { formato: "array" | "objeto" | "ausente" | "invalido"; processos: ProcessCoverage[] };

const isEmpty = (v: unknown): boolean =>
  v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0) || (typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length === 0);

function fill(obj: Record<string, unknown>, key: string): FieldFill {
  if (!(key in obj)) return "ausente";
  return isEmpty(obj[key]) ? "vazio" : "preenchido";
}

export function snapshotFieldCoverage(snapshot: unknown): SnapshotCoverage {
  if (snapshot === null || snapshot === undefined) return { formato: "ausente", processos: [] };
  const list = Array.isArray(snapshot) ? snapshot : typeof snapshot === "object" ? [snapshot] : null;
  if (!list) return { formato: "invalido", processos: [] };
  const processos = list
    .filter((p): p is Record<string, unknown> => !!p && typeof p === "object" && !Array.isArray(p))
    .map((p): ProcessCoverage => {
      const campos: Record<string, FieldFill> = {};
      for (const key of Object.keys(p).sort()) if (key !== "movimentos") campos[key] = fill(p, key);
      const movs = Array.isArray(p.movimentos) ? (p.movimentos as unknown[]).filter((m): m is Record<string, unknown> => !!m && typeof m === "object") : [];
      const movimentosPorCampo: Record<string, number> = {};
      for (const m of movs) for (const key of Object.keys(m)) if (!isEmpty(m[key])) movimentosPorCampo[key] = (movimentosPorCampo[key] ?? 0) + 1;
      const subcampos: Record<string, number> = {};
      const count = (prefix: string, v: unknown) => {
        for (const el of Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []) {
          if (!el || typeof el !== "object") continue;
          for (const [k, x] of Object.entries(el as Record<string, unknown>)) if (!isEmpty(x)) subcampos[`${prefix}.${k}`] = (subcampos[`${prefix}.${k}`] ?? 0) + 1;
        }
      };
      for (const [k, v] of Object.entries(p)) if (k !== "movimentos") count(k, v);
      for (const m of movs) for (const [k, v] of Object.entries(m)) count(`movimentos.${k}`, v);
      return {
        subcampos: Object.fromEntries(Object.entries(subcampos).sort(([x], [y]) => x.localeCompare(y))),
        campos,
        movimentos: movs.length,
        movimentosPorCampo: Object.fromEntries(Object.entries(movimentosPorCampo).sort(([a], [b]) => a.localeCompare(b))),
        restritoPorSigilo: typeof p.restritoPorSigilo === "boolean" ? p.restritoPorSigilo : null,
      };
    });
  return { formato: Array.isArray(snapshot) ? "array" : "objeto", processos };
}
