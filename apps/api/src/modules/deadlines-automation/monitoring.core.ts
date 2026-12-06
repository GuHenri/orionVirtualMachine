import type { Confidentiality } from "@juridico-ia/domain";

/**
 * Regras puras do monitoramento (sem banco, rede ou relógio próprio): quando uma fonte venceu e que janela do DJEN consultar.
 * Como o relógio vem do banco (última tentativa e última varredura completa), ligar o sistema depois de um tempo parado produz
 * "vencido" na primeira conferência e a janela cobre todo o período em que ficou desligado.
 */
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Vence quando nunca rodou ou quando o intervalo já passou desde a última tentativa. */
export function isDue(lastRunAt: Date | null, now: Date, intervalMs: number): boolean {
  return lastRunAt === null || now.getTime() - lastRunAt.getTime() >= intervalMs;
}

export type DjenWindow = { start: string; end: string; baseline: boolean };

/**
 * Janela de datas do DJEN. Sem varredura completa anterior é a LINHA DE BASE (últimos `baselineDays`, sem avisar). Depois, parte da
 * última varredura completa menos a sobreposição, e vai até hoje: se o sistema ficou dias desligado, a janela cresce e recupera tudo.
 */
export function djenWindow(lastOkAt: Date | null, now: Date, o: { overlapDays: number; baselineDays: number }): DjenWindow {
  const end = iso(now);
  if (lastOkAt === null) return { start: iso(new Date(now.getTime() - (o.baselineDays - 1) * DAY)), end, baseline: true };
  const start = new Date(lastOkAt.getTime() - o.overlapDays * DAY);
  return { start: iso(start > now ? now : start), end, baseline: false };
}

/** Sigilo conclusivo novo prevalece; sem dado conclusivo, mantém o anterior (nunca rebaixa RESTRITO para DESCONHECIDO). */
export function mergeConfidentiality(previous: Confidentiality, observed: Confidentiality): Confidentiality {
  return observed === "UNKNOWN" ? previous : observed;
}
