import { reviewReasonLabel } from "../prazos/labels";

const PROPRIOS: Record<string, string> = { REVISAO_HUMANA_OBRIGATORIA: "Revisão humana obrigatória" };

/** Código de motivo em texto para o advogado; o que já é frase passa como está. */
export function rotuloDeMotivo(codigo: string): string {
  if (!/^[A-Z0-9_]+(:[A-Z0-9_]+)*$/.test(codigo)) return codigo;
  return PROPRIOS[codigo] ?? reviewReasonLabel(codigo) ?? codigo;
}
