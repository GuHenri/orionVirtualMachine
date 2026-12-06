import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, Inject, Post, Req, UnauthorizedException } from "@nestjs/common";
import { structuredLog } from "@juridico-ia/observability";
import type { Principal } from "@juridico-ia/security";
import type { Request } from "express";
import type pg from "pg";
import { withTenantTx } from "../../database/pool";
import { declareAdvocateSchema } from "../deadlines/deadlines.schemas";
import { denyIfUnauthorized, resolvePrincipal } from "../platform/authorization/authorization.service";
import { IdentityService } from "../platform/identity/identity.service";
import type { AutomationRuntimeConfig } from "./automation.config";
import { DeadlinesAutomationService } from "./automation.service";

const COOKIE = "jid";
const CSRF = "jcsrf";

/**
 * Cadastro da OAB + consulta automática + sugestões de prazo. Reusa a capability `representation:manage` (nenhuma permissão nova) e
 * exige flag PRÓPRIA (`PRAZOS_AUTOMATION_ENABLED`, desligada por padrão) mais os pré-requisitos do módulo. O tenant sai SEMPRE da
 * sessão. A resposta traz só estado e contadores: nunca OAB, número de processo, nome ou teor. Nada é confirmado automaticamente.
 */
@Controller("prazos/automacao")
export class DeadlinesAutomationController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject("PG_POOL") private readonly pool: pg.Pool,
    @Inject("AUTOMATION_RUNTIME") private readonly runtime: AutomationRuntimeConfig,
    @Inject(DeadlinesAutomationService) private readonly automation: DeadlinesAutomationService,
  ) {}

  @Post("oab")
  @HttpCode(202)
  async iniciar(@Body() body: unknown, @Req() req: Request) {
    const principal = await this.guard(req, true);
    const parsed = declareAdvocateSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: parsed.error.issues.map((i) => i.message).join("; ") });
    return this.automation.start(principal, parsed.data);
  }

  /** Caminho próprio: `GET /prazos/:id` do módulo de prazos capturaria `/prazos/automacao`. */
  @Get("execucoes")
  async listar(@Req() req: Request) {
    const principal = await this.guard(req, false);
    return this.automation.list(principal);
  }

  private async guard(req: Request, csrf: boolean): Promise<Principal> {
    const principal = await this.requirePrincipal(req);
    this.rejectSpoofedTenant(req, principal.tenantId);
    if (csrf) {
      const cookie = req.cookies?.[CSRF];
      const header = req.header("x-csrf-token");
      if (!cookie || !header || cookie !== header) throw new ForbiddenException({ code: "CSRF", message: "CSRF inválido" });
    }
    if (!this.runtime.enabled || !this.runtime.prerequisitesMet) {
      throw new ForbiddenException({ code: "AUTOMATION_DISABLED", message: "Consulta automática desabilitada (PRAZOS_AUTOMATION_ENABLED e pré-requisitos do módulo)." });
    }
    await denyIfUnauthorized(this.pool, principal, "representation:manage", "deadline_automation");
    structuredLog("info", "deadline_automation.request", { method: req.method });
    return principal;
  }

  private rejectSpoofedTenant(req: Request, sessionTenantId: string): void {
    const body = req.body as Record<string, unknown> | undefined;
    const claimed = [body && typeof body === "object" ? body.tenantId : undefined, body && typeof body === "object" ? body.tenant_id : undefined, req.query.tenantId, req.query.tenant_id, req.header("x-tenant-id")]
      .filter((v): v is string => typeof v === "string" && v !== "");
    if (claimed.some((c) => c !== sessionTenantId)) throw new ForbiddenException({ code: "TENANT_CLAIM_REJECTED", message: "Tenant no pedido foi rejeitado" });
  }

  private async requirePrincipal(req: Request): Promise<Principal> {
    const token = req.cookies?.[COOKIE];
    if (!token) throw new UnauthorizedException({ code: "UNAUTHENTICATED", message: "Sessão ausente" });
    try {
      const claims = await this.identity.verifySession(token);
      return await withTenantTx(this.pool, claims.tenantId, (client) => resolvePrincipal(client, claims));
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw new UnauthorizedException({ code: "UNAUTHENTICATED", message: "Sessão inválida" });
    }
  }
}
