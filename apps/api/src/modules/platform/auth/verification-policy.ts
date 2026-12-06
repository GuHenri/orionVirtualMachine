/**
 * Política de aprovação da titularidade da OAB (código puro, sem banco). A declaração do usuário e o e-mail confirmado são
 * PRÉ-REQUISITOS e nunca bastam. Exige evidência forte, nome conciliado (ou divergência justificada por escrito), situação
 * regular e, com `minReviewers >= 2`, que o aprovador seja diferente de quem registrou a evidência.
 */
export const STRONG_EVIDENCE_KINDS = ["REVIEWER_OFFICIAL_CONSULT", "OFFICIAL_REGISTRY_MATCH", "ICP_BRASIL_SIGNATURE"] as const;
export type EvidenceKind = (typeof STRONG_EVIDENCE_KINDS)[number];

export type EvidenceRecord = {
  id: string;
  kind: EvidenceKind;
  recordedBy: string | null;
  payload: { nomeNoRegistro?: string; situacao?: "REGULAR" | "IRREGULAR" | "OUTRA" };
};

export type PolicyInput = {
  claimStatus: string;
  emailVerified: boolean;
  declarationVersion: string | null;
  referenceName: string | null;
  evidence: readonly EvidenceRecord[];
  approver: string;
  minReviewers: number;
  nameDivergenceJustification?: string;
};

export type PolicyOutcome = { ok: boolean; violations: string[]; displayName: string | null; evidenceIds: string[] };

export const normalizeName = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();

export function evaluateVerificationPolicy(input: PolicyInput): PolicyOutcome {
  const violations: string[] = [];
  if (input.claimStatus !== "PENDING_IDENTITY_VERIFICATION") violations.push("CLAIM_NAO_PENDENTE");
  if (!input.emailVerified) violations.push("EMAIL_NAO_CONFIRMADO");
  if (!input.declarationVersion) violations.push("DECLARACAO_AUSENTE");

  const strong = input.evidence.filter((e) => (STRONG_EVIDENCE_KINDS as readonly string[]).includes(e.kind));
  if (strong.some((e) => e.payload.situacao === "IRREGULAR")) violations.push("SITUACAO_IRREGULAR");
  const usable = strong.filter((e) => e.payload.situacao === "REGULAR" && e.payload.nomeNoRegistro);
  if (usable.length === 0) violations.push("EVIDENCIA_FORTE_AUSENTE");

  // Nome: se houver referência (DJEN), a evidência deve conciliar; senão a divergência precisa de justificativa escrita.
  let displayName: string | null = usable[0]?.payload.nomeNoRegistro ?? null;
  if (usable.length > 0 && input.referenceName) {
    const match = usable.find((e) => normalizeName(e.payload.nomeNoRegistro!) === normalizeName(input.referenceName!));
    if (match) displayName = match.payload.nomeNoRegistro!;
    else if (!input.nameDivergenceJustification || input.nameDivergenceJustification.trim().length < 20) violations.push("NOME_DIVERGENTE_SEM_JUSTIFICATIVA");
  }

  // Duas pessoas distintas: quem registrou a evidência utilizável não pode ser o único a aprovar.
  const independent = usable.filter((e) => e.recordedBy === null || e.recordedBy !== input.approver);
  if (usable.length > 0 && input.minReviewers >= 2 && independent.length === 0) violations.push("REVISOR_UNICO");

  return { ok: violations.length === 0, violations, displayName, evidenceIds: usable.map((e) => e.id) };
}
