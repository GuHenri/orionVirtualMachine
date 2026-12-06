import type { CalendarMode } from "./types";

const WEEK = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"] as const;

const pad = (n: number) => String(n).padStart(2, "0");

/** AAAA-MM-DD no fuso local (sem passar por UTC). */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "domingo, 01/11/2026" */
export function longDate(d: Date): string {
  return new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
}

/** "26/10/2026" a partir de AAAA-MM-DD (ou ISO completo); sem conversão de fuso. */
export function brDate(value: string | null): string {
  const m = value ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null;
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "—";
}

/** Dias inteiros entre duas datas AAAA-MM-DD (b - a). */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number) as [number, number, number];
  const [by, bm, bd] = b.split("-").map(Number) as [number, number, number];
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** "hoje", "ontem", "há 6 dias" para uma data passada. */
export function relativeDays(iso: string | null, today: string): string {
  const m = iso ? /^(\d{4}-\d{2}-\d{2})/.exec(iso) : null;
  if (!m) return "";
  const n = daysBetween(m[1]!, today);
  if (n === 0) return "hoje";
  if (n === 1) return "ontem";
  return n > 1 ? `há ${n} dias` : `em ${-n} dias`;
}

export type CalendarDay = { iso: string; weekday: string; day: string; isToday: boolean };

/** 14 dias começando hoje ("proximos") ou terminando hoje ("ultimos"). */
export function calendarWindow(today: Date, mode: CalendarMode, size = 14): CalendarDay[] {
  const offset = mode === "proximos" ? 0 : -(size - 1);
  return Array.from({ length: size }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset + i);
    return { iso: isoDay(d), weekday: WEEK[d.getDay()]!, day: pad(d.getDate()), isToday: isoDay(d) === isoDay(today) };
  });
}

export function initials(name: string | null): string {
  if (!name) return "—";
  const parts = name.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "")).toUpperCase() || "—";
}

/** Situação de um prazo em relação a hoje (texto + gravidade). Só apresentação: a data vem do motor de prazos. */
export function prazoSituacao(data: string, hoje: string): { rotulo: string; nivel: "crit" | "warn" | "mute" } {
  const n = daysBetween(hoje, data);
  if (n < 0) return { rotulo: "Vencido", nivel: "crit" };
  if (n === 0) return { rotulo: "Hoje", nivel: "warn" };
  return { rotulo: `Em ${n} dia${n > 1 ? "s" : ""}`, nivel: n <= 7 ? "warn" : "mute" };
}
