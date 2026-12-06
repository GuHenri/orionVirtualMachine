import { BadRequestException, ConflictException, ServiceUnavailableException } from "@nestjs/common";
import { DECLARATION_TEXT, NAME_SOURCE_NOTICE, SOLO_LAWYER_CAPABILITIES, type IdentityLevel, type OnboardingState, type RegisterStart } from "@juridico-ia/contracts";
import { structuredLog } from "@juridico-ia/observability";
import { compare, hash } from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";
import { withTenantTx } from "../../../database/pool";
import { normalizeOab, normalizeUf, oabHint } from "../../deadlines/advocate-identity";
import { insertAudit } from "../audit/audit.repository";
import type { IdentityService } from "../identity/identity.service";
import type { AuthRuntimeConfig } from "./auth.config";
import type { Mailer, MailKind } from "./mailer";
import type { OabRegistryLookup } from "./oab-registry";
import type { OabVault } from "./oab-vault";

export type LoginOutcome =
  | { kind: "TENANT"; token: string; userId: string; tenantId: string; state: OnboardingState }
  | { kind: "CHOOSE_WORKSPACE"; token: string };

export type Workspace = { membership_id: string; user_id: string; tenant_id: string; tenant_name: string; profile_code: string; display_name: string };

export type DraftView = {
  oab: { numero: string; uf: string };
  estado: "ENCONTRADO" | "NAO_ENCONTRADO" | "INDISPONIVEL";
  nome: string | null;
  origemNome: "DJEN_REFERENCE" | null;
  aviso: string;
  declaracao: string;
};

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");
const SLUG_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const newSlug = () => `adv-${Array.from(randomBytes(10), (b) => SLUG_ALPHABET[b % SLUG_ALPHABET.length]).join("")}`;
const invalidCredentials = () => Object.assign(new Error("INVALID_CREDENTIALS"), { code: "INVALID_CREDENTIALS" });

type IdentityRow = { id: string; password_hash: string; status: string; locked_until: Date | null; onboarding_required: boolean; email_verified_at: Date | null };

/**
 * Cadastro, login global, e-mail e senha. Regras que este serviço garante:
 *  - respostas iguais existindo ou não a conta (login, cadastro, reenvio, recuperação): sem enumeração;
 *  - tokens de uso único, só o hash no banco; senha só em bcrypt; OAB só cifrada/HMAC;
 *  - conta nova nasce SEM capabilities e fica PENDING_IDENTITY_VERIFICATION até uma verificação independente.
 */
export class AuthService {
  private readonly dummyHash: Promise<string>;

  constructor(
    private readonly pool: pg.Pool,
    private readonly identity: IdentityService,
    private readonly cfg: AuthRuntimeConfig,
    private readonly vault: OabVault | null,
    private readonly lookup: OabRegistryLookup,
    private readonly mailer: Mailer,
  ) {
    this.dummyHash = hash(randomBytes(16).toString("hex"), cfg.bcryptCost);
  }

  // ───────────── cadastro (duas telas) ─────────────

  async startRegistration(input: RegisterStart): Promise<{ draftToken: string; expiresAt: Date; view: DraftView }> {
    if (!this.vault) throw new ServiceUnavailableException({ code: "REGISTRATION_UNAVAILABLE", message: "Cadastro indisponível no momento." });
    const uf = normalizeUf(input.uf);
    const oab = normalizeOab(input.numeroOab);
    if (!uf || !oab) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "UF ou OAB inválida." });
    const found = await this.lookup.lookup(uf, oab).catch(() => ({ status: "UNAVAILABLE" as const }));
    const sealed = this.vault.seal(oab);
    const draftToken = newToken();
    const expiresAt = new Date(Date.now() + this.cfg.draftTtlMs);
    const name = found.status === "FOUND" ? found.name : null;
    await this.pool.query(`SELECT app_private.auth_draft_create($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [
      sha256(draftToken),
      input.email,
      await hash(input.password, this.cfg.bcryptCost),
      uf,
      this.vault.globalHmac(uf, oab),
      sealed.keyId,
      oabHint(oab),
      sealed.cipher,
      name,
      name ? "DJEN_REFERENCE" : "NONE",
      expiresAt,
    ]);
    return {
      draftToken,
      expiresAt,
      view: {
        oab: { numero: oab, uf },
        estado: found.status === "FOUND" ? "ENCONTRADO" : found.status === "NOT_FOUND" ? "NAO_ENCONTRADO" : "INDISPONIVEL",
        nome: name,
        origemNome: name ? "DJEN_REFERENCE" : null,
        aviso: name ? NAME_SOURCE_NOTICE : "Não foi possível obter um nome confiável para esta OAB. Seu cadastro seguirá pendente de verificação independente; nenhuma informação foi inventada.",
        declaracao: DECLARATION_TEXT,
      },
    };
  }

  /** Cria a conta pendente. Resposta única (e-mail novo ou já existente): quem recebe a diferença é a caixa de e-mail. */
  async confirmRegistration(draftToken: string, textVersion: string): Promise<void> {
    const declSha = sha256(`${DECLARATION_TEXT}|${textVersion}`);
    let row: { o_identity_id: string | null; o_email: string } | undefined;
    try {
      row = (
        await this.pool.query<{ o_identity_id: string | null; o_email: string }>(`SELECT * FROM app_private.auth_register($1,$2,$3,$4,$5)`, [
          sha256(draftToken),
          textVersion,
          declSha,
          newSlug(),
          SOLO_LAWYER_CAPABILITIES,
        ])
      ).rows[0];
    } catch (err) {
      if ((err as { message?: string }).message?.includes("DRAFT_INVALID")) throw new BadRequestException({ code: "DRAFT_INVALID", message: "O cadastro expirou. Preencha os dados novamente." });
      throw err;
    }
    if (!row) return;
    if (row.o_identity_id) await this.sendToken(row.o_identity_id, row.o_email, "EMAIL_VERIFICATION");
    else await this.deliver({ to: row.o_email, kind: "SIGNUP_ATTEMPT_EXISTING" });
  }

  async cancelRegistration(draftToken: string): Promise<void> {
    await this.pool.query(`SELECT app_private.auth_draft_delete($1)`, [sha256(draftToken)]);
  }

  // ───────────── login global ─────────────

  async login(emailRaw: string, password: string): Promise<LoginOutcome> {
    const email = emailRaw.trim().toLowerCase();
    const found = (await this.pool.query<IdentityRow>(`SELECT * FROM app_private.auth_find_identity($1)`, [email])).rows[0];
    const usable = found && found.status === "ACTIVE" && found.password_hash.startsWith("$2");
    const okIdentity = await compare(password, usable ? found.password_hash : await this.dummyHash);
    const locked = Boolean(found?.locked_until && new Date(found.locked_until).getTime() > Date.now());

    if (found && usable && okIdentity && !locked) return this.openIdentity(found.id);

    // Contas antigas (sem identidade): a senha antiga prova a conta. Só migra para uma identidade NOVA; se já existe identidade
    // para o e-mail (talvez ainda não confirmada), a conta antiga entra sozinha, sem ser vinculada.
    const legacy = (await this.pool.query<{ user_id: string; tenant_id: string; password_hash: string }>(`SELECT * FROM app_private.auth_legacy_users($1)`, [email])).rows;
    const matches: typeof legacy = [];
    for (const l of legacy) if (l.password_hash.startsWith("$2") && (await compare(password, l.password_hash))) matches.push(l);
    if (matches.length === 0) {
      // Bloqueio progressivo SÓ no caminho da identidade e só quando nenhuma conta antiga confere: senha certa de conta antiga
      // nunca conta como falha (antes, uma identidade com o mesmo e-mail fazia o login legítimo do dono bloquear a conta).
      if (found && usable && !locked) await this.pool.query(`SELECT app_private.auth_login_failed($1)`, [found.id]);
      throw invalidCredentials();
    }
    if (!found) {
      const created = (await this.pool.query<{ id: string | null }>(`SELECT app_private.auth_create_identity($1,$2,false,false) AS id`, [email, await hash(password, this.cfg.bcryptCost)])).rows[0]?.id;
      if (created) {
        for (const m of matches) await this.pool.query(`SELECT app_private.auth_link_legacy($1,$2)`, [created, m.user_id]);
        return this.openIdentity(created);
      }
    }
    const first = matches[0]!;
    return this.tenantOutcome({ userId: first.user_id, tenantId: first.tenant_id }, null, "password");
  }

  private async openIdentity(identityId: string): Promise<LoginOutcome> {
    await this.pool.query(`SELECT app_private.auth_login_ok($1)`, [identityId]);
    const spaces = await this.workspaces(identityId);
    if (spaces.length === 0) throw invalidCredentials();
    if (spaces.length === 1) return this.tenantOutcome({ userId: spaces[0]!.user_id, tenantId: spaces[0]!.tenant_id }, identityId, "password");
    // Vários escritórios: só depois de autenticar o usuário escolhe, e a lista não é exibida antes.
    return { kind: "CHOOSE_WORKSPACE", token: await this.identity.issueIdentitySession(identityId) };
  }

  private async tenantOutcome(c: { userId: string; tenantId: string }, identityId: string | null, origin: string): Promise<LoginOutcome> {
    const token = await this.identity.issueTenantSession(c, identityId);
    await withTenantTx(this.pool, c.tenantId, (client) =>
      insertAudit(client, { tenantId: c.tenantId, actorUserId: c.userId, action: "identity.login", entity: "user", entityId: c.userId, result: "SUCCESS", origin }),
    );
    const state = await this.stateOfUser(c.userId);
    return { kind: "TENANT", token, userId: c.userId, tenantId: c.tenantId, state };
  }

  async workspaces(identityId: string): Promise<Workspace[]> {
    return (await this.pool.query<Workspace>(`SELECT * FROM app_private.auth_workspaces($1)`, [identityId])).rows;
  }

  /** Escolha do escritório: o `workspaceId` precisa pertencer à identidade AUTENTICADA; o tenant nunca vem do cliente. */
  async selectWorkspace(identityId: string, membershipId: string, previousJti: string): Promise<{ token: string; userId: string; tenantId: string }> {
    const ws = (await this.workspaces(identityId)).find((w) => w.membership_id === membershipId);
    if (!ws) throw Object.assign(new Error("ACCESS_DENIED"), { code: "ACCESS_DENIED" });
    await this.pool.query(`SELECT app_private.auth_session_revoke($1, 'WORKSPACE_SELECTED')`, [previousJti]);
    const token = await this.identity.issueTenantSession({ userId: ws.user_id, tenantId: ws.tenant_id }, identityId);
    await withTenantTx(this.pool, ws.tenant_id, (client) =>
      insertAudit(client, { tenantId: ws.tenant_id, actorUserId: ws.user_id, action: "identity.workspace_selected", entity: "user", entityId: ws.user_id, result: "SUCCESS", origin: "password" }),
    );
    return { token, userId: ws.user_id, tenantId: ws.tenant_id };
  }

  async stateOfUser(userId: string): Promise<OnboardingState> {
    return ((await this.pool.query<{ s: OnboardingState }>(`SELECT app_private.auth_state_of_user($1) AS s`, [userId])).rows[0]?.s ?? "ACTIVE") as OnboardingState;
  }

  async stateOfIdentity(identityId: string): Promise<OnboardingState> {
    return ((await this.pool.query<{ s: OnboardingState }>(`SELECT app_private.auth_state_of_identity($1) AS s`, [identityId])).rows[0]?.s ?? "ACTIVE") as OnboardingState;
  }

  /** AUTODECLARADA só no perfil restrito (inscrição já verificada para outra identidade); VERIFICADA para conta ativa (nome confirmado no cadastro, revisão independente ou conta antiga, D-031). Sem nível antes de confirmar o e-mail. */
  levelOf(state: OnboardingState): IdentityLevel | null {
    return state === "ACTIVE_DECLARED" ? "AUTODECLARADA" : state === "ACTIVE" ? "VERIFICADA" : null;
  }

  async identityOfUser(userId: string): Promise<string | null> {
    return (await this.pool.query<{ id: string | null }>(`SELECT app_private.auth_identity_of_user($1) AS id`, [userId])).rows[0]?.id ?? null;
  }

  async claimOf(identityId: string) {
    const r = (
      await this.pool.query<{ claim_id: string; uf: string; oab_hint: string; status: string; reference_name: string | null; name_source: string; declared_version: string | null; declared_at: Date | null }>(
        `SELECT * FROM app_private.auth_claim_of_identity($1)`,
        [identityId],
      )
    ).rows[0];
    if (!r) return null;
    return {
      status: r.status,
      uf: r.uf,
      oabFinal: `••${r.oab_hint}`,
      nome: r.reference_name,
      origemNome: r.name_source === "DJEN_REFERENCE" ? ("DJEN_REFERENCE" as const) : null,
      declaracao: { versao: r.declared_version, em: r.declared_at?.toISOString() ?? null, comprovaTitularidade: false as const },
    };
  }

  // ───────────── e-mail e senha ─────────────

  async verifyEmail(token: string): Promise<"OK" | "EXPIRED" | "USED" | "INVALID"> {
    const r = (await this.pool.query<{ o_outcome: "OK" | "EXPIRED" | "USED" | "INVALID" }>(`SELECT * FROM app_private.auth_email_verify($1)`, [sha256(token)])).rows[0];
    return r?.o_outcome ?? "INVALID";
  }

  /** Reenvio sem revelar nada: só envia se a conta existe e ainda não confirmou. */
  async resendVerificationByEmail(email: string): Promise<void> {
    const found = (await this.pool.query<IdentityRow>(`SELECT * FROM app_private.auth_find_identity($1)`, [email])).rows[0];
    if (found && found.status === "ACTIVE" && !found.email_verified_at && found.onboarding_required) await this.sendToken(found.id, email, "EMAIL_VERIFICATION");
  }

  async resendVerificationForIdentity(identityId: string): Promise<void> {
    const email = (await this.pool.query<{ e: string | null }>(`SELECT app_private.auth_identity_email($1) AS e`, [identityId])).rows[0]?.e;
    const verified = (await this.pool.query<{ v: boolean }>(`SELECT app_private.auth_is_verified($1) AS v`, [identityId])).rows[0]?.v;
    if (email && !verified) await this.sendToken(identityId, email, "EMAIL_VERIFICATION");
  }

  async requestPasswordReset(email: string): Promise<void> {
    const target = (await this.pool.query<{ id: string | null }>(`SELECT app_private.auth_reset_target($1) AS id`, [email])).rows[0]?.id;
    if (target) await this.sendToken(target, email, "PASSWORD_RESET");
  }

  async resetPassword(token: string, password: string): Promise<"OK" | "EXPIRED" | "USED" | "INVALID"> {
    const r = (
      await this.pool.query<{ o_outcome: "OK" | "EXPIRED" | "USED" | "INVALID"; o_identity_id: string | null }>(`SELECT * FROM app_private.auth_password_reset($1,$2)`, [sha256(token), await hash(password, this.cfg.bcryptCost)])
    ).rows[0];
    return r?.o_outcome ?? "INVALID";
  }

  private async sendToken(identityId: string, email: string, purpose: Extract<MailKind, "EMAIL_VERIFICATION" | "PASSWORD_RESET">): Promise<void> {
    const token = newToken();
    const ttl = purpose === "EMAIL_VERIFICATION" ? this.cfg.emailTokenTtlMs : this.cfg.resetTokenTtlMs;
    await this.pool.query(`SELECT app_private.auth_token_issue($1,$2,$3,$4)`, [identityId, purpose, sha256(token), new Date(Date.now() + ttl)]);
    const path = purpose === "EMAIL_VERIFICATION" ? "confirmar-email" : "redefinir-senha";
    await this.deliver({ to: email, kind: purpose, link: `${this.cfg.siteUrl}/${path}?token=${token}` });
  }

  /** Falha de envio nunca vaza para a resposta (iguala os caminhos) nem registra destinatário ou link. */
  private async deliver(message: { to: string; kind: MailKind; link?: string }): Promise<void> {
    try {
      await this.mailer.send(message);
    } catch (e) {
      // Só o código normalizado do adaptador (ex.: MAIL_PROVIDER_HTTP_403), nunca a mensagem bruta, o destinatário ou o link.
      const raw = e instanceof Error ? e.message : "";
      const code = /^MAIL_PROVIDER_(HTTP_\d{3}|NETWORK|UNAVAILABLE)$/.test(raw) ? raw : "MAIL_SEND_FAILED";
      structuredLog("error", "auth.mail_failed", { kind: message.kind, code });
    }
  }

  // ───────────── verificação do titular (leitura da OAB para a descoberta) ─────────────

  openVerifiedOab(row: { uf: string; key_id: string; oab_ciphertext: string }): { uf: string; numeroOab: string } {
    const oab = this.vault?.open(row.key_id, row.oab_ciphertext);
    if (!oab) throw new ConflictException({ code: "OAB_UNAVAILABLE", message: "Não foi possível recuperar a inscrição." });
    return { uf: row.uf, numeroOab: oab };
  }

  /** Cifra da inscrição para a descoberta: claim PENDENTE (autodeclarada) ou VERIFICADA, com e-mail confirmado; nunca rejeitada/revogada. */
  async activeClaimCipher(identityId: string): Promise<{ uf: string; key_id: string; oab_ciphertext: string; claim_status: string } | null> {
    return (await this.pool.query<{ uf: string; key_id: string; oab_ciphertext: string; claim_status: string }>(`SELECT * FROM app_private.auth_active_claim_cipher($1)`, [identityId])).rows[0] ?? null;
  }
}
