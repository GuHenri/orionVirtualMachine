import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, Inject, Param, Post, Query, Req, UnauthorizedException } from "@nestjs/common";
import { structuredLog } from "@juridico-ia/observability";
import type { Principal } from "@juridico-ia/security";
import type { Request } from "express";
import type pg from "pg";
import { z } from "zod";
import { withTenantTx } from "../../database/pool";
import { denyIfUnauthorized, resolvePrincipal } from "../platform/authorization/authorization.service";
import { IdentityService } from "../platform/identity/identity.service";
import type { DeadlinesRuntimeConfig } from "./deadlines.config";
import { correctRepresentationSchema, declareAdvocateSchema, declareRepresentationSchema, deactivateAdvocateSchema, listRepresentationsSchema, withdrawRepresentationSchema } from "./deadlines.schemas";
import type { DeadlinesService } from "./deadlines.service";
import type { AdvocateLinksService } from "./links.service";

const COOKIE = "jid";
const CSRF = "jcsrf";
const uuid = z.string().uuid();

/**
 * Vínculos de prazos: cadastro e correção do advogado monitorado e do polo representado. Capability PRÓPRIA
 * (`representation:manage`), separada de `deadline:confirm`, e flag PRÓPRIA (`PRAZOS_LINKS_ENABLED`, desligada por padrão),
 * independente da revisão de prazos. A capability NÃO autoriza ler processos: estas rotas só devolvem ids, UF, máscara do
 * processo e polo. O tenant sai SEMPRE da sessão; qualquer alegação divergente é negada. Declaração humana não comprova
 * habilitação nos autos (D-021/D-022).
 */
@Controller("prazos/vinculos")
export class DeadlineLinksController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject("PG_POOL") private readonly pool: pg.Pool,
    @Inject("DEADLINES_RUNTIME") private readonly runtime: DeadlinesRuntimeConfig,
    @Inject("DEADLINE_LINKS_SERVICE") private readonly links: AdvocateLinksService,
    @Inject("DEADLINES_SERVICE") private readonly deadlines: DeadlinesService,
  ) {}

  @Post("advogados")
  async declararAdvogado(@Body() body: unknown, @Req() req: Request) {
    const principal = await this.guard(req, true);
    return this.links.declareAdvocate(principal, this.parse(declareAdvocateSchema, body));
  }

  @Get("advogados")
  async listarAdvogados(@Req() req: Request) {
    const principal = await this.guard(req, false);
    return this.links.listAdvocates(principal);
  }

  @Post("advogados/:id/desativar")
  @HttpCode(200)
  async desativarAdvogado(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const principal = await this.guard(req, true);
    return this.links.deactivateAdvocate(principal, this.id(id), this.parse(deactivateAdvocateSchema, body).motivo);
  }

  @Post("representacoes")
  async declararRepresentacao(@Body() body: unknown, @Req() req: Request) {
    const principal = await this.guard(req, true);
    return this.links.declareRepresentation(principal, this.parse(declareRepresentationSchema, body));
  }

  @Get("representacoes")
  async listarRepresentacoes(@Query() query: unknown, @Req() req: Request) {
    const principal = await this.guard(req, false);
    return this.links.listRepresentations(principal, this.parse(listRepresentationsSchema, pickProcess(query)));
  }

  @Post("representacoes/:id/corrigir")
  @HttpCode(200)
  async corrigirRepresentacao(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const principal = await this.guard(req, true);
    return this.links.correctRepresentation(principal, this.id(id), this.parse(correctRepresentationSchema, body).polo);
  }

  @Post("representacoes/:id/retirar")
  @HttpCode(200)
  async retirarRepresentacao(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const principal = await this.guard(req, true);
    return this.links.withdrawRepresentation(principal, this.id(id), this.parse(withdrawRepresentationSchema, body).motivo);
  }

  /**
   * Reclassificação EXPLÍCITA do destinatário dos prazos (não finalizados) do processo do vínculo. Só reavalia a classe a partir
   * da evidência guardada e dos vínculos atuais; nunca promove, nunca confirma. Ver D-027.
   */
  @Post("representacoes/:id/reclassificar")
  @HttpCode(200)
  async reclassificar(@Param("id") id: string, @Req() req: Request) {
    const principal = await this.guard(req, true);
    const processNumber = await this.links.processOfRepresentation(principal, this.id(id));
    return this.deadlines.reclassifyRecipients(principal, processNumber);
  }

  private id(value: string): string {
    const p = uuid.safeParse(value);
    if (!p.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Identificador inválido." });
    return p.data;
  }

  private parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
    const p = schema.safeParse(value ?? {});
    if (!p.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: p.error.issues.map((i) => i.message).join("; ") });
    return p.data;
  }

  private async guard(req: Request, csrf: boolean): Promise<Principal> {
    const principal = await this.requirePrincipal(req);
    this.rejectSpoofedTenant(req, principal.tenantId);
    if (csrf) {
      const cookie = req.cookies?.[CSRF];
      const header = req.header("x-csrf-token");
      if (!cookie || !header || cookie !== header) throw new ForbiddenException({ code: "CSRF", message: "CSRF inválido" });
    }
    if (!this.runtime.linksEnabled) {
      throw new ForbiddenException({ code: "LINKS_DISABLED", message: "Gestão de vínculos desabilitada (PRAZOS_LINKS_ENABLED)." });
    }
    await denyIfUnauthorized(this.pool, principal, "representation:manage", "deadline_link");
    structuredLog("info", "deadline_links.request", { method: req.method });
    return principal;
  }

  /** O tenant NUNCA é autoridade vinda do cliente: qualquer alegação diferente da sessão é negada. */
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

/** Só `processo` entra no schema estrito; as alegações de tenant já foram tratadas em `rejectSpoofedTenant`. */
function pickProcess(query: unknown): unknown {
  const q = (query ?? {}) as Record<string, unknown>;
  return q.processo === undefined ? {} : { processo: q.processo };
}
