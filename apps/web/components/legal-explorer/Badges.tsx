import { SOURCE_LABEL, type Coverage, type CoverageStatus, type SourceId } from "./types";

const STATUS: Record<CoverageStatus, { label: string; icon: string; color: string; bg: string }> = {
  ok: { label: "Com dados", icon: "✓", color: "var(--color-ok)", bg: "#e4f1ea" },
  "sem-dados": { label: "Sem dados", icon: "–", color: "var(--mc-mut, #5c6570)", bg: "#eceff2" },
  parcial: { label: "Parcial", icon: "!", color: "#8a5200", bg: "#fbefd9" },
  erro: { label: "Erro", icon: "✕", color: "var(--mc-hi, var(--color-danger))", bg: "#f6e1e1" },
  timeout: { label: "Timeout", icon: "⏱", color: "var(--mc-hi, var(--color-danger))", bg: "#f6e1e1" },
};

const SOURCE_COLOR: Record<SourceId, string> = { djen: "#2c5c8a", datajud: "#5a3d8a", jurisprudencia: "#1f5c45" };

const chip = { display: "inline-flex", alignItems: "center", gap: 4, borderRadius: 999, padding: "2px 8px", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap" } as const;

/** Indica de qual fonte veio cada dado; as fontes nunca são misturadas sem rótulo. */
export function SourceBadge({ source }: { source: SourceId }) {
  return (
    <span style={{ ...chip, color: SOURCE_COLOR[source], border: `1px solid ${SOURCE_COLOR[source]}`, background: "white" }}>{SOURCE_LABEL[source]}</span>
  );
}

/** Estado nunca depende só da cor: ícone + texto + descrição acessível. */
export function CoverageBadge({ coverage, source }: { coverage: Coverage; source?: SourceId }) {
  const s = STATUS[coverage.status];
  const detail = `${source ? SOURCE_LABEL[source] + ": " : ""}${coverage.mensagem}${coverage.httpStatus ? ` HTTP ${coverage.httpStatus}.` : ""}`;
  return (
    <span title={detail} aria-label={detail} style={{ ...chip, color: s.color, background: s.bg }}>
      <span aria-hidden="true">{s.icon}</span>
      {s.label}
    </span>
  );
}
