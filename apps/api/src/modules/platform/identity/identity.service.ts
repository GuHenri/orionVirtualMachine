import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import type pg from "pg";

export type SessionClaims = {
  userId: string;
  tenantId: string;
  /** Presente nas sessões revogáveis. Tokens anteriores à migração (sem jti) valem até expirar (no máximo 8h) e não são revogáveis. */
  jti?: string;
};

export type AnySession =
  | { kind: "TENANT"; userId: string; tenantId: string; jti?: string }
  | { kind: "IDENTITY"; identityId: string; jti: string };

const SESSION_TTL_SECONDS = 8 * 60 * 60;
const unauthenticated = () => Object.assign(new Error("UNAUTHENTICATED"), { code: "UNAUTHENTICATED" });

@Injectable()
export class IdentityService {
  constructor(
    private readonly pool: pg.Pool,
    private readonly sessionSecret: Uint8Array,
  ) {}

  /** Sessão de um usuário em um tenant. `identityId` nulo = conta antiga (login com escritório), ainda assim revogável. */
  async issueTenantSession(claims: { userId: string; tenantId: string }, identityId: string | null): Promise<string> {
    const jti = randomUUID();
    const expires = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
    await this.pool.query(`SELECT app_private.auth_session_create($1, $2, 'TENANT', $3, $4, $5)`, [jti, identityId, claims.userId, claims.tenantId, expires]);
    return new SignJWT({ tenantId: claims.tenantId })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(claims.userId)
      .setJti(jti)
      .setIssuedAt()
      .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
      .sign(this.sessionSecret);
  }

  /** Sessão sem tenant: só serve para escolher o escritório depois de autenticar. Nenhum endpoint de dados a aceita. */
  async issueIdentitySession(identityId: string): Promise<string> {
    const jti = randomUUID();
    const expires = new Date(Date.now() + 15 * 60 * 1000);
    await this.pool.query(`SELECT app_private.auth_session_create($1, $2, 'IDENTITY', NULL, NULL, $3)`, [jti, identityId, expires]);
    return new SignJWT({ scope: "identity" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(identityId)
      .setJti(jti)
      .setIssuedAt()
      .setExpirationTime("15m")
      .sign(this.sessionSecret);
  }

  private async assertActive(jti: unknown): Promise<void> {
    // #80: sessão sem jti não existe em auth_sessions, logo não pode ser revogada (logout, troca de senha): recusada.
    if (typeof jti !== "string") throw unauthenticated();
    const r = await this.pool.query<{ ok: boolean }>(`SELECT app_private.auth_session_active($1) AS ok`, [jti]);
    if (!r.rows[0]?.ok) throw unauthenticated();
  }

  /** Sessão de TENANT (a única aceita pelos endpoints de dados). Sessão de identidade, expirada ou revogada: não autenticada. */
  async verifySession(token: string): Promise<SessionClaims> {
    const { payload } = await jwtVerify(token, this.sessionSecret, { algorithms: ["HS256"] });
    const userId = payload.sub;
    const tenantId = payload.tenantId;
    if (payload.scope === "identity" || typeof userId !== "string" || typeof tenantId !== "string") throw unauthenticated();
    await this.assertActive(payload.jti);
    return { userId, tenantId, jti: typeof payload.jti === "string" ? payload.jti : undefined };
  }

  async verifyAnySession(token: string): Promise<AnySession> {
    const { payload } = await jwtVerify(token, this.sessionSecret, { algorithms: ["HS256"] });
    if (typeof payload.sub !== "string") throw unauthenticated();
    if (payload.scope === "identity") {
      if (typeof payload.jti !== "string") throw unauthenticated();
      await this.assertActive(payload.jti);
      return { kind: "IDENTITY", identityId: payload.sub, jti: payload.jti };
    }
    if (typeof payload.tenantId !== "string") throw unauthenticated();
    await this.assertActive(payload.jti);
    return { kind: "TENANT", userId: payload.sub, tenantId: payload.tenantId, jti: typeof payload.jti === "string" ? payload.jti : undefined };
  }

  /** Logout real: revoga a sessão no servidor (token inválido ou antigo é ignorado). */
  async revokeToken(token: string | undefined, reason = "LOGOUT"): Promise<void> {
    if (!token) return;
    try {
      const { payload } = await jwtVerify(token, this.sessionSecret, { algorithms: ["HS256"] });
      if (typeof payload.jti === "string") await this.pool.query(`SELECT app_private.auth_session_revoke($1, $2)`, [payload.jti, reason]);
    } catch {
      /* token expirado/inválido: nada a revogar */
    }
  }
}
