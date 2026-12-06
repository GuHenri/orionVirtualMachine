import { DomainError } from "../errors";
import { assertAiCannotPublish, type ActorKind } from "../invariants";
import { assertTransition } from "../state-machines";

/**
 * Transições do artefato de análise (`AIArtifact`, ADR 005). A IA/sistema só gera e encaminha para revisão;
 * aprovar, rejeitar e publicar são atos humanos auditados.
 */
const AI_ALLOWED_TARGETS = new Set(["DRAFT", "SOURCE_INCOMPLETE", "REVIEW_REQUIRED"]);

export function assertAnalysisTransition(args: { from: string; to: string; actor: ActorKind; approvedByHuman?: boolean }): void {
  const { from, to, actor, approvedByHuman = false } = args;
  assertTransition("aiArtifact", from, to);
  if (actor !== "human" && !AI_ALLOWED_TARGETS.has(to)) {
    throw new DomainError("AI_CANNOT_DECIDE_ANALYSIS", `${actor} não move a análise para ${to}: decisão humana auditada`);
  }
  if (actor === "human" && (to === "APPROVED" || to === "REJECTED" || to === "PUBLISHED") && !approvedByHuman) {
    throw new DomainError("HUMAN_DECISION_NOT_RECORDED", `${to} exige decisão humana registrada`);
  }
  assertAiCannotPublish(actor, to, approvedByHuman);
}
