/**
 * Prioridade de atenção do escritório (página principal). Regra DETERMINÍSTICA e explicável, nunca decidida pela IA:
 *  - o prazo vem do motor de prazos (vencimento adotado pelo advogado ou, sem decisão, o sugerido pelo motor);
 *  - a prioridade da IA (triagem da última análise válida) é só um sinal a mais, sempre "sujeito a revisão".
 * Nível: URGENTE (prazo vencido ou em até 3 dias, ou IA URGENTE), ALTA (até 7 dias, ou IA ALTA), MEDIA (há prazo aberto
 * ou prazo extraído aguardando conferência, ou IA MEDIA), BAIXA (o resto). Desempate: prazo mais próximo, depois publicação mais recente.
 */
export type AttentionLevel = "URGENTE" | "ALTA" | "MEDIA" | "BAIXA";
const ORDER: Record<AttentionLevel, number> = { URGENTE: 0, ALTA: 1, MEDIA: 2, BAIXA: 3 };
const AI: Record<string, AttentionLevel> = { URGENTE: "URGENTE", ALTA: "ALTA", MEDIA: "MEDIA", BAIXA: "BAIXA" };

export type AttentionInput = {
  /** Próximo vencimento ainda aberto (AAAA-MM-DD) e se foi adotado pelo advogado. */
  nextDueDate: string | null;
  nextDueConfirmed: boolean;
  /** Prazos extraídos que ainda aguardam a conferência do advogado (com ou sem data sugerida). */
  toReview?: number;
  /** Prioridade sugerida pela IA na última análise ainda válida (null sem análise). */
  aiPriority: string | null;
  lastPublication: string | null;
};

export type Attention = { nivel: AttentionLevel; diasParaVencer: number | null; motivos: string[] };

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

export function attentionFor(x: AttentionInput, today: string): Attention {
  const motivos: string[] = [];
  const dias = x.nextDueDate ? daysBetween(today, x.nextDueDate) : null;
  let nivel: AttentionLevel = "BAIXA";
  const raise = (n: AttentionLevel) => {
    if (ORDER[n] < ORDER[nivel]) nivel = n;
  };
  if (dias !== null) {
    const origem = x.nextDueConfirmed ? "confirmado pelo advogado" : "sugerido pelo motor, a confirmar";
    if (dias < 0) motivos.push(`Prazo vencido há ${-dias} dia(s) (${origem})`);
    else if (dias === 0) motivos.push(`Prazo vence hoje (${origem})`);
    else motivos.push(`Prazo vence em ${dias} dia(s) (${origem})`);
    raise(dias <= 3 ? "URGENTE" : dias <= 7 ? "ALTA" : "MEDIA");
  }
  if (x.toReview && x.toReview > 0) {
    motivos.push(`${x.toReview} prazo(s) aguardando sua conferência`);
    raise("MEDIA");
  }
  const ia = x.aiPriority ? AI[x.aiPriority] : undefined;
  if (ia) {
    motivos.push(`IA sugeriu prioridade ${ia.toLowerCase()} (sujeito a revisão)`);
    raise(ia);
  }
  return { nivel, diasParaVencer: dias, motivos };
}

export function compareAttention(a: Attention & { ultimaPublicacao: string | null }, b: Attention & { ultimaPublicacao: string | null }): number {
  if (ORDER[a.nivel] !== ORDER[b.nivel]) return ORDER[a.nivel] - ORDER[b.nivel];
  const da = a.diasParaVencer ?? Number.POSITIVE_INFINITY;
  const db = b.diasParaVencer ?? Number.POSITIVE_INFINITY;
  if (da !== db) return da - db;
  return (b.ultimaPublicacao ?? "").localeCompare(a.ultimaPublicacao ?? "");
}
