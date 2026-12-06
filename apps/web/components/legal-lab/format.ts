/** Data como informada pela fonte (sem converter fuso): AAAA-MM-DD[ HH:mm]. */
export function formatSourceDate(value: string | null): string {
  if (!value) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value);
  if (!m) return value;
  return `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}:${m[5]}` : ""}`;
}

/** Datas em ISO UTC da jurisprudência (ex.: 03:00Z = meia-noite em Brasília) exibidas como dia em Brasília. */
export function formatBrasiliaDay(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short" }).format(d);
}

export function formatCnj(digits: string | null): string {
  if (!digits || !/^\d{20}$/.test(digits)) return digits ?? "—";
  return `${digits.slice(0, 7)}-${digits.slice(7, 9)}.${digits.slice(9, 13)}.${digits[13]}.${digits.slice(14, 16)}.${digits.slice(16)}`;
}
