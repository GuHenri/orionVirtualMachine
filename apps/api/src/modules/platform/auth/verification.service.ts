import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from "@nestjs/common";
import type { ReviewerDecisionInput, ReviewerEvidenceInput } from "@juridico-ia/contracts";
import { createHash } from "node:crypto";
import type pg from "pg";
import { normalizeOab, oabHint, type AdvocateKeyring } from "../../deadlines/advocate-identity";
import type { AuthRuntimeConfig } from "./auth.config";
import type { OabVault } from "./oab-vault";
import { evaluateVerificationPolicy, type EvidenceRecord } from "./verification-policy";

type ClaimRow = {
  claim_id: string; identity_id: string; tenant_id: string; user_id: string; uf: string; key_id: string; global_hmac: string; oab_hint: string; oab_ciphertext: string | null;
  reference_name: string | null; name_source: string; status: string; email_verified: boolean; declared_version: string | null; declared_at: Date | null; conflicts: number;
};
type EvidenceRow = { id: string; kind: EvidenceRecord["kind"]; recorded_by: string | null; recorded_at: Date; payload: EvidenceRecord["payload"]; content_sha256: string };

const notReviewer = (err: unknown) => (err as { code?: string }).code === "42501" && String((err as Error).message).includes("NOT_REVIEWER");

/**
 * Verificação administrativa independente da titularidade. A aprovação NUNCA é arbitrária: depende de evidência forte registrada,
 * nome conciliado, situação regular e (padrão) de DOIS revisores distintos; toda ação é auditada em `oab_verification_events`
 * (append-only) e em `audit_events` do tenant. A decisão e a leitura da política ocorrem sob o mesmo bloqueio da linha.
 */
export class VerificationService {
  constructor(
    private readonly pool: pg.Pool,
    private readonly cfg: AuthRuntimeConfig,
    private readonly vault: OabVault | null,
    private readonly keyring: AdvocateKeyring | null,
  ) {}

  async isReviewer(identityId: string): Promise<boolean> {
    return Boolean((await this.pool.query<{ r: boolean }>(`SELECT app_private.auth_is_reviewer($1) AS r`, [identityId])).rows[0]?.r);
  }

  private async guarded<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (notReviewer(err)) throw new ForbiddenException({ code: "ACCESS_DENIED", message: "Acesso restrito" });
      throw err;
    }
  }

  list(reviewer: string) {
    return this.guarded(async () => {
      const r = await this.pool.query(`SELECT * FROM app_private.auth_review_list($1)`, [reviewer]);
      return {
        itens: r.rows.map((x) => ({ id: x.claim_id, uf: x.uf, oabFinal: `••${x.oab_hint}`, nomeReferencia: x.reference_name, origemNome: x.name_source, emailConfirmado: x.email_verified, evidencias: Number(x.evidence_count), outrosPedidosParaAMesmaInscricao: Number(x.duplicates), autodeclaradaDesde: x.created_at.toISOString(), criadoEm: x.created_at.toISOString() })),
      };
    });
  }

  /** O revisor vê a inscrição (decifrada pontualmente) só para consultá-la no cadastro oficial; nunca dados processuais. */
  detail(reviewer: string, claimId: string) {
    return this.guarded(async () => {
      const claim = (await this.pool.query<ClaimRow>(`SELECT * FROM app_private.auth_review_get($1,$2,false)`, [reviewer, claimId])).rows[0];
      if (!claim) throw new NotFoundException({ code: "NOT_FOUND", message: "Recurso indisponível" });
      const evidence = (await this.pool.query<EvidenceRow>(`SELECT * FROM app_private.auth_review_evidence($1,$2)`, [reviewer, claimId])).rows;
      const oab = claim.oab_ciphertext && this.vault ? this.vault.open(claim.key_id, claim.oab_ciphertext) : null;
      return {
        id: claim.claim_id,
        status: claim.status,
        uf: claim.uf,
        numeroOab: oab,
        nomeReferencia: claim.reference_name,
        origemNome: claim.name_source,
        emailConfirmado: claim.email_verified,
        declaracao: { versao: claim.declared_version, em: claim.declared_at?.toISOString() ?? null, comprovaTitularidade: false },
        outrosPedidosParaAMesmaInscricao: claim.conflicts,
        evidencias: evidence.map((e) => ({ id: e.id, tipo: e.kind, registradaPorMim: e.recorded_by === reviewer, registradaEm: e.recorded_at.toISOString(), situacao: e.payload.situacao ?? null })),
        politica: this.evaluate(claim, evidence, reviewer, undefined),
      };
    });
  }

  addEvidence(reviewer: string, claimId: string, input: ReviewerEvidenceInput) {
    return this.guarded(async () => {
      const payload = { nomeNoRegistro: input.nomeNoRegistro, situacao: input.situacao, consultadoEm: input.consultadoEm, hashRegistro: input.hashRegistro };
      const sha = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
      try {
        const id = (await this.pool.query<{ id: string }>(`SELECT app_private.auth_review_add_evidence($1,$2,$3,$4,$5) AS id`, [reviewer, claimId, input.tipo, JSON.stringify(payload), sha])).rows[0]!.id;
        return { id };
      } catch (err) {
        if (String((err as Error).message).includes("CLAIM_NOT_PENDING")) throw new ConflictException({ code: "CLAIM_NOT_PENDING", message: "O pedido não está pendente." });
        throw err;
      }
    });
  }

  decide(reviewer: string, claimId: string, input: ReviewerDecisionInput) {
    return this.guarded(async () => {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        const claim = (await client.query<ClaimRow>(`SELECT * FROM app_private.auth_review_get($1,$2,true)`, [reviewer, claimId])).rows[0];
        if (!claim) throw new NotFoundException({ code: "NOT_FOUND", message: "Recurso indisponível" });
        const evidence = (await client.query<EvidenceRow>(`SELECT * FROM app_private.auth_review_evidence($1,$2)`, [reviewer, claimId])).rows;
        let outcome = "REJECTED";
        if (input.decisao === "APROVAR") {
          const policy = this.evaluate(claim, evidence, reviewer, input.divergenciaNome);
          if (!policy.ok) throw new UnprocessableEntityException({ code: "POLICY_NOT_SATISFIED", message: "A verificação não satisfaz a política de aprovação.", violacoes: policy.violations });
          if (!this.vault || !this.keyring || !claim.oab_ciphertext) throw new ServiceUnavailableException({ code: "IDENTITY_KEY_UNAVAILABLE", message: "Chaveiro de identidade indisponível." });
          const oab = normalizeOab(this.vault.open(claim.key_id, claim.oab_ciphertext));
          if (!oab) throw new ServiceUnavailableException({ code: "IDENTITY_KEY_UNAVAILABLE", message: "Chaveiro de identidade indisponível." });
          const keyId = this.keyring.activeKeyId;
          const advocateHmac = this.keyring.identity(claim.tenant_id, keyId, claim.uf, oab);
          outcome = (
            await client.query<{ r: string }>(`SELECT app_private.auth_review_decide($1,$2,'APROVAR',$3,$4::uuid[],$5,$6,$7,$8) AS r`, [reviewer, claimId, input.justificativa, policy.evidenceIds, advocateHmac, keyId, oabHint(oab), policy.displayName])
          ).rows[0]!.r;
        } else {
          outcome = (await client.query<{ r: string }>(`SELECT app_private.auth_review_decide($1,$2,'REJEITAR',$3,'{}'::uuid[],NULL,NULL,NULL,NULL) AS r`, [reviewer, claimId, input.justificativa])).rows[0]!.r;
        }
        await client.query("COMMIT");
        return { id: claimId, status: outcome };
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        if ((err as { code?: string }).code === "23505") throw new ConflictException({ code: "OAB_ALREADY_VERIFIED", message: "Esta inscrição já está verificada para outra identidade." });
        if (String((err as Error).message).includes("CLAIM_NOT_PENDING")) throw new ConflictException({ code: "CLAIM_NOT_PENDING", message: "O pedido não está pendente." });
        if (err instanceof BadRequestException) throw err;
        throw err;
      } finally {
        client.release();
      }
    });
  }

  private evaluate(claim: ClaimRow, evidence: EvidenceRow[], reviewer: string, divergence: string | undefined) {
    return evaluateVerificationPolicy({
      claimStatus: claim.status,
      emailVerified: claim.email_verified,
      declarationVersion: claim.declared_version,
      referenceName: claim.reference_name,
      evidence: evidence.map((e) => ({ id: e.id, kind: e.kind, recordedBy: e.recorded_by, payload: e.payload })),
      approver: reviewer,
      minReviewers: this.cfg.reviewMinReviewers,
      nameDivergenceJustification: divergence,
    });
  }
}
