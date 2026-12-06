import { ALERT_LABEL, NATUREZA_LABEL, STATUS_LABEL, type AlertLevel, type DeadlineStatus, type Natureza } from "./types";

const chip = { display: "inline-flex", alignItems: "center", gap: 4, borderRadius: 999, padding: "2px 8px", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap" } as const;

const ALERT_STYLE: Record<AlertLevel, { icon: string; color: string; bg: string }> = {
  VENCIDO: { icon: "✕", color: "#8a1c1c", bg: "#f6e1e1" },
  VENCE_HOJE: { icon: "!", color: "#8a1c1c", bg: "#f6e1e1" },
  ATE_48H: { icon: "!", color: "#8a5200", bg: "#fbefd9" },
  ATE_3_DIAS: { icon: "⏱", color: "#8a5200", bg: "#fbefd9" },
  NORMAL: { icon: "✓", color: "#1f5c45", bg: "#e4f1ea" },
  INATIVO: { icon: "–", color: "#5c6570", bg: "#eceff2" },
};

/** Estado nunca depende só da cor: ícone + texto. */
export function AlertBadge({ level, days }: { level: AlertLevel; days: number | null }) {
  const s = ALERT_STYLE[level];
  const extra = days !== null && level !== "VENCIDO" && level !== "INATIVO" ? ` (${days} d)` : "";
  return (
    <span style={{ ...chip, color: s.color, background: s.bg }}>
      <span aria-hidden="true">{s.icon}</span>
      {ALERT_LABEL[level]}
      {extra}
    </span>
  );
}

export function StatusBadge({ status }: { status: DeadlineStatus }) {
  return <span style={{ ...chip, color: "#2c5c8a", border: "1px solid #2c5c8a", background: "white" }}>{STATUS_LABEL[status]}</span>;
}

/** Deixa explícito que um cálculo não revisado NUNCA é prazo fatal. */
export function NaturezaBadge({ natureza }: { natureza: Natureza }) {
  const reviewed = natureza === "LAWYER_CONFIRMED_SYSTEM_CALCULATION" || natureza === "LAWYER_MANUAL_ENTRY";
  return <span style={{ ...chip, color: reviewed ? "#1f5c45" : "#8a5200", background: reviewed ? "#e4f1ea" : "#fbefd9" }}>{NATUREZA_LABEL[natureza]}</span>;
}
