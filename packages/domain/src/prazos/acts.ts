/**
 * Classificação do TIPO do ato processual a partir do `tipoDocumento` informado pela fonte (DJEN). Só descreve o ato;
 * nunca calcula nem presume prazo: identificar uma sentença ou um acórdão NÃO gera vencimento (decisão D-024).
 */
export type ActKind = "SENTENCA" | "ACORDAO_OU_EMENTA" | "DECISAO" | "DESPACHO" | "CERTIDAO" | "PAUTA_OU_EDITAL" | "OUTRO" | "DESCONHECIDO";

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export function classifyAct(documentType: string | null | undefined): ActKind {
  if (!documentType || !documentType.trim()) return "DESCONHECIDO";
  const t = strip(documentType);
  if (/\bsentenca\b/.test(t)) return "SENTENCA";
  if (/\b(acordao|ementa)\b/.test(t)) return "ACORDAO_OU_EMENTA";
  if (/\bpauta\b|\bedital\b/.test(t)) return "PAUTA_OU_EDITAL";
  if (/\bdecisao\b/.test(t)) return "DECISAO";
  if (/\bdespacho\b/.test(t)) return "DESPACHO";
  if (/\bcertidao\b/.test(t)) return "CERTIDAO";
  return "OUTRO";
}
