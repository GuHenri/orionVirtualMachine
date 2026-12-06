/**
 * Minimização na exibição (LGPD): o número do processo nunca aparece completo nas listas e avisos.
 * Formato CNJ (20 dígitos) vira `•••••••-••.AAAA.J.TR.OOOO` (mantém ano, justiça, tribunal e origem);
 * qualquer outro valor mantém só os 4 últimos caracteres.
 */
export function maskProcessNumber(n: string): string {
  const m = /^\d{7}\d{2}(\d{4})(\d)(\d{2})(\d{4})$/.exec(n);
  if (m) return `•••••••-••.${m[1]}.${m[2]}.${m[3]}.${m[4]}`;
  return `${"•".repeat(Math.max(0, n.length - 4))}${n.slice(-4)}`;
}
