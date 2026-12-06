import { ForbiddenException, HttpException, UnauthorizedException } from "@nestjs/common";
import type { Principal } from "@juridico-ia/security";
import type { Request, Response } from "express";
import type pg from "pg";
import { withTenantTx } from "../../../database/pool";
import { resolvePrincipal } from "../authorization/authorization.service";
import type { AnySession, IdentityService, SessionClaims } from "../identity/identity.service";

export const COOKIE = "jid";
export const CSRF = "jcsrf";
export const DRAFT = "jdraft";

export function setSessionCookies(res: Response, token: string, csrf: string, secure: boolean): void {
  const base = { sameSite: "lax" as const, secure, path: "/" };
  res.cookie(COOKIE, token, { ...base, httpOnly: true });
  res.cookie(CSRF, csrf, { ...base, httpOnly: false });
}

export function clearSessionCookies(res: Response): void {
  res.clearCookie(COOKIE, { path: "/" });
  res.clearCookie(CSRF, { path: "/" });
}

/** Autenticação e proteções comuns dos endpoints novos. O tenant sai SEMPRE da sessão, nunca do pedido. */
export class AuthGuard {
  constructor(
    private readonly identity: IdentityService,
    private readonly pool: pg.Pool,
  ) {}

  assertCsrf(req: Request): void {
    const cookie = req.cookies?.[CSRF];
    const header = req.header("x-csrf-token");
    if (!cookie || !header || cookie !== header) throw new ForbiddenException({ code: "CSRF", message: "CSRF inválido" });
  }

  rejectTenantClaim(req: Request, sessionTenantId?: string): void {
    const body = req.body as Record<string, unknown> | undefined;
    const claimed = [body && typeof body === "object" ? body.tenantId : undefined, body && typeof body === "object" ? body.tenant_id : undefined, req.query.tenantId, req.query.tenant_id, req.header("x-tenant-id")]
      .filter((v): v is string => typeof v === "string" && v !== "");
    if (claimed.some((c) => c !== sessionTenantId)) throw new ForbiddenException({ code: "TENANT_CLAIM_REJECTED", message: "Tenant no pedido foi rejeitado" });
  }

  private token(req: Request): string {
    const token = req.cookies?.[COOKIE];
    if (!token) throw new UnauthorizedException({ code: "UNAUTHENTICATED", message: "Sessão ausente" });
    return token;
  }

  async anySession(req: Request): Promise<AnySession> {
    try {
      return await this.identity.verifyAnySession(this.token(req));
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw new UnauthorizedException({ code: "UNAUTHENTICATED", message: "Sessão inválida" });
    }
  }

  async identitySession(req: Request): Promise<Extract<AnySession, { kind: "IDENTITY" }>> {
    const s = await this.anySession(req);
    if (s.kind !== "IDENTITY") throw new ForbiddenException({ code: "ACCESS_DENIED", message: "Acesso restrito" });
    this.rejectTenantClaim(req, undefined);
    return s;
  }

  async tenant(req: Request, opts: { allowPending?: boolean } = {}): Promise<{ principal: Principal; claims: SessionClaims }> {
    try {
      const claims = await this.identity.verifySession(this.token(req));
      const principal = await withTenantTx(this.pool, claims.tenantId, (client) => resolvePrincipal(client, claims, opts));
      this.rejectTenantClaim(req, principal.tenantId);
      return { principal, claims };
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw new UnauthorizedException({ code: "UNAUTHENTICATED", message: "Sessão inválida" });
    }
  }
}
