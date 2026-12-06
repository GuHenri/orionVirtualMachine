import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import { structuredLog } from "@juridico-ia/observability";
import type { Capability } from "@juridico-ia/contracts";
import type { Principal } from "@juridico-ia/security";
import type { Request, Response } from "express";
import type pg from "pg";
import { z } from "zod";
import { withTenantTx } from "../../database/pool";
import { denyIfUnauthorized, resolvePrincipal } from "../platform/authorization/authorization.service";
import { canonicalHash, IdempotencyConflictError, runIdempotent } from "../platform/idempotency/idempotency.service";
import { IdentityService } from "../platform/identity/identity.service";
import type { DeadlinesRuntimeConfig } from "./deadlines.config";
import { calendarQuerySchema, confirmSchema, correctSchema, dismissSchema, listQuerySchema, manualSchema, simulateSchema } from "./deadlines.schemas";
import type { DeadlinesService } from "./deadlines.service";

const COOKIE = "jid";
const CSRF = "jcsrf";
const uuid = z.string().uuid();

/**
 * Prazos Processuais. Endpoints NOVOS e aditivos, desligados por padrão (`PRAZOS_ENABLED=true`). O tenant sai SEMPRE da
 * sessão: qualquer `tenantId` no corpo, na query ou no cabeçalho que difira da sessão é rejeitado. Leitura e simulação
 * exigem `deadline:create`; confirmar, corrigir, descartar e registrar manualmente exigem `deadline:confirm` (só o
 * advogado, D-013). Não há autorização POR PROCESSO no modelo atual (só tenant + capability): ver ressalva em
 * Docs/domain/regras-prazos.md. Nenhuma rota recebe teor de publicação nem consulta fontes externas.
 */
@Controller("prazos")
export class DeadlinesController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject("PG_POOL") private readonly pool: pg.Pool,
    @Inject("DEADLINES_RUNTIME") private readonly runtime: DeadlinesRuntimeConfig,
    @Inject("DEADLINES_SERVICE") private readonly service: DeadlinesService,
  ) {}

  @Get("calendario")
  async calendario(@Query() query: unknown, @Req() req: Request) {
    await this.guard(req, "deadline:create", { csrf: false });
    const q = this.parse(calendarQuerySchema, query);
    return this.service.describeCalendar(q.ano);
  }

  @Post("simulacao")
  @HttpCode(200)
  async simulacao(@Body() body: unknown, @Req() req: Request) {
    await this.guard(req, "deadline:create", { csrf: true });
    const input = this.parse(simulateSchema, body);
    return { simulacao: true, resultado: this.service.simulate(input) };
  }

  @Get("candidatos")
  async candidatos(@Query() query: unknown, @Req() req: Request) {
    const principal = await this.guard(req, "deadline:create", { csrf: false });
    const q = this.parse(listQuerySchema, query);
    // candidatos = prazos extraídos ainda sem decisão humana
    return this.service.list(principal, { ...q, status: q.status ?? ["SUGGESTED", "PENDING_REVIEW"] });
  }

  @Get("alertas")
  async alertas(@Req() req: Request) {
    const principal = await this.guard(req, "deadline:create", { csrf: false });
    return this.service.alerts(principal);
  }

  @Get()
  async listar(@Query() query: unknown, @Req() req: Request) {
    const principal = await this.guard(req, "deadline:create", { csrf: false });
    return this.service.list(principal, this.parse(listQuerySchema, query));
  }

  @Post("manual")
  async manual(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const principal = await this.guard(req, "deadline:confirm", { csrf: true, review: true });
    const input = this.parse(manualSchema, body);
    return this.idempotent(req, res, principal, "deadlines.manual", body, 201, () => this.service.registerManual(principal, input));
  }

  @Get(":id")
  async detalhe(@Param("id") id: string, @Req() req: Request) {
    const principal = await this.guard(req, "deadline:create", { csrf: false });
    return this.service.detail(principal, this.id(id));
  }

  @Post(":id/confirmar")
  @HttpCode(200)
  async confirmar(@Param("id") id: string, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const principal = await this.guard(req, "deadline:confirm", { csrf: true, review: true });
    const input = this.parse(confirmSchema, body ?? {});
    const deadlineId = this.id(id);
    return this.idempotent(req, res, principal, "deadlines.confirm", { id: deadlineId, ...input }, 200, () => this.service.confirm(principal, deadlineId, input.fundamento));
  }

  @Post(":id/corrigir")
  @HttpCode(200)
  async corrigir(@Param("id") id: string, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const principal = await this.guard(req, "deadline:confirm", { csrf: true, review: true });
    const input = this.parse(correctSchema, body);
    const deadlineId = this.id(id);
    return this.idempotent(req, res, principal, "deadlines.correct", { id: deadlineId, ...input }, 200, () => this.service.correct(principal, deadlineId, input.vencimento, input.justificativa));
  }

  @Post(":id/descartar")
  @HttpCode(200)
  async descartar(@Param("id") id: string, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const principal = await this.guard(req, "deadline:confirm", { csrf: true, review: true });
    const input = this.parse(dismissSchema, body);
    const deadlineId = this.id(id);
    return this.idempotent(req, res, principal, "deadlines.dismiss", { id: deadlineId, ...input }, 200, () => this.service.dismiss(principal, deadlineId, input.justificativa));
  }

  /** `Idempotency-Key` é opcional, como no padrão existente: com a chave, repetir o mesmo pedido devolve a mesma resposta. */
  private async idempotent<T extends object>(req: Request, res: Response, principal: Principal, operation: string, payload: unknown, okStatus: number, run: () => Promise<T>): Promise<T> {
    const key = req.header("idempotency-key");
    if (!key) {
      const out = await run();
      res.status(okStatus);
      return out;
    }
    try {
      // A chave é reservada e concluída em transações curtas próprias; a mutação roda na transação do serviço, sem conexão presa (runIdempotent).
      const result = await runIdempotent<T>(this.pool, {
        tenantId: principal.tenantId,
        operation,
        key,
        requestHash: canonicalHash("POST", operation, payload),
        run: async () => ({ status: okStatus, body: await run() }),
      });
      res.status(result.status);
      return result.body;
    } catch (err) {
      if (err instanceof IdempotencyConflictError) throw new ConflictException({ code: err.code, message: "Chave idempotente incompatível" });
      throw err;
    }
  }

  private id(raw: string): string {
    const p = uuid.safeParse(raw);
    if (!p.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Identificador de prazo inválido." });
    return p.data;
  }

  private parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
    const p = schema.safeParse(value ?? {});
    if (!p.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: p.error.issues.map((i) => i.message).join("; ") });
    return p.data;
  }

  private async guard(req: Request, capability: Capability, opts: { csrf: boolean; review?: boolean }): Promise<Principal> {
    const principal = await this.requirePrincipal(req);
    this.rejectSpoofedTenant(req, principal.tenantId);
    if (opts.csrf) {
      const cookie = req.cookies?.[CSRF];
      const header = req.header("x-csrf-token");
      if (!cookie || !header || cookie !== header) throw new ForbiddenException({ code: "CSRF", message: "CSRF inválido" });
    }
    if (!this.runtime.apiEnabled) {
      throw new ForbiddenException({ code: "DEADLINES_DISABLED", message: "Módulo de prazos desabilitado (PRAZOS_ENABLED=true liga, após revisão jurídica e decisões de LGPD)." });
    }
    if (opts.review && !this.runtime.reviewActionsEnabled) {
      throw new ForbiddenException({ code: "REVIEW_ACTIONS_DISABLED", message: "Confirmar, corrigir, descartar e registrar prazos está desabilitado (PRAZOS_REVIEW_ENABLED): não há autorização por processo no modelo atual." });
    }
    await denyIfUnauthorized(this.pool, principal, capability, "process_deadline");
    structuredLog("info", "deadlines.request", { capability, method: req.method });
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
