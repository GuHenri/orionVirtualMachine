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
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import { inputChars } from "@juridico-ia/domain";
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
import type { AiAnalysisRuntimeConfig } from "./ai-analysis.config";
import { approveSchema, automaticGenerateSchema, generateSchema, listQuerySchema, publishSchema, rejectSchema } from "./ai-analysis.schemas";
import type { AiAnalysisService } from "./ai-analysis.service";

const COOKIE = "jid";
const CSRF = "jcsrf";
const uuid = z.string().uuid();

/**
 * Análise Processual com IA (RF07, ADR 013). Endpoints NOVOS e aditivos, desligados por padrão (`AI_ANALYSIS_ENABLED=true`).
 * O tenant sai SEMPRE da sessão (qualquer alegação diferente é rejeitada). Gerar/consultar exige `ai:generate`; rejeitar,
 * `ai:review`; aprovar e publicar, `ai:approve` (só o advogado) e a flag `AI_ANALYSIS_REVIEW_ENABLED`. A IA nunca aprova,
 * rejeita nem publica: toda decisão é humana e auditada. O corpo do POST traz o teor (só em memória, nunca persistido).
 */
@Controller("analises-processuais")
export class AiAnalysisController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject("PG_POOL") private readonly pool: pg.Pool,
    @Inject("AI_ANALYSIS_RUNTIME") private readonly runtime: AiAnalysisRuntimeConfig,
    @Inject("AI_ANALYSIS_SERVICE") private readonly service: AiAnalysisService,
  ) {}

  @Post()
  async gerar(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const principal = await this.guard(req, "ai:generate", { csrf: true });
    // Modo automático: o contexto vem do que o Orion já tem (DataJud coletado, representação, prazos); teto aplicado na montagem.
    if (body && typeof body === "object" && (body as { modo?: unknown }).modo === "ORION") {
      const auto = this.parse(automaticGenerateSchema, body);
      return this.idempotent(req, res, principal, "ai-analysis.generate-orion", auto, 201, () => this.service.generateFromOrion(principal, auto));
    }
    const { novaAnalise, ...input } = this.parse(generateSchema, body);
    // Teto do contexto ANTES de qualquer chamada ao provedor (cota da camada gratuita). Só números na resposta.
    if (inputChars(input) > this.runtime.maxInputChars) {
      throw new PayloadTooLargeException({ code: "CONTEXTO_EXCEDE_LIMITE", message: `O contexto ultrapassa o limite de ${this.runtime.maxInputChars} caracteres configurado para a análise com IA.` });
    }
    return this.idempotent(req, res, principal, "ai-analysis.generate", { ...input, novaAnalise }, 201, () => this.service.generate(principal, input, { reuse: !novaAnalise }));
  }

  @Get()
  async listar(@Query() query: unknown, @Req() req: Request) {
    const principal = await this.guard(req, "ai:generate", { csrf: false });
    return this.service.list(principal, this.parse(listQuerySchema, query));
  }

  /** Processos acompanhados pelo escritório para análise automática, com a cota do dia. Antes de `:id` (rota estática). */
  @Get("processos")
  async processos(@Req() req: Request) {
    const principal = await this.guard(req, "ai:generate", { csrf: false });
    return this.service.listProcesses(principal);
  }

  @Get(":id")
  async detalhe(@Param("id") id: string, @Req() req: Request) {
    const principal = await this.guard(req, "ai:generate", { csrf: false });
    return this.service.detail(principal, this.id(id));
  }

  @Post(":id/rejeitar")
  @HttpCode(200)
  async rejeitar(@Param("id") id: string, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const principal = await this.guard(req, "ai:review", { csrf: true });
    const input = this.parse(rejectSchema, body);
    const analysisId = this.id(id);
    return this.idempotent(req, res, principal, "ai-analysis.reject", { id: analysisId, ...input }, 200, () => this.service.reject(principal, analysisId, input.justificativa));
  }

  @Post(":id/aprovar")
  @HttpCode(200)
  async aprovar(@Param("id") id: string, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const principal = await this.guard(req, "ai:approve", { csrf: true, review: true });
    const input = this.parse(approveSchema, body);
    const analysisId = this.id(id);
    return this.idempotent(req, res, principal, "ai-analysis.approve", { id: analysisId, ...input }, 200, () => this.service.approve(principal, analysisId, input.justificativa));
  }

  @Post(":id/publicar")
  @HttpCode(200)
  async publicar(@Param("id") id: string, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const principal = await this.guard(req, "ai:approve", { csrf: true, review: true });
    const input = this.parse(publishSchema, body);
    const analysisId = this.id(id);
    return this.idempotent(req, res, principal, "ai-analysis.publish", { id: analysisId, ...input }, 200, () => this.service.publish(principal, analysisId, input.justificativa));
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
      const result = await runIdempotent<T>(this.pool, {
        tenantId: principal.tenantId,
        operation,
        key,
        // Só o hash do corpo é guardado (inclui o teor, mas nunca o teor em si).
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
    if (!p.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Identificador de análise inválido." });
    return p.data;
  }

  private parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
    const p = schema.safeParse(value ?? {});
    // Só mensagens de validação por campo: o zod não ecoa o valor recebido (que pode ser teor).
    if (!p.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: p.error.issues.map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`).join("; ") });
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
      throw new ForbiddenException({ code: "AI_ANALYSIS_DISABLED", message: "Análise processual com IA desabilitada (AI_ANALYSIS_ENABLED=true liga, após revisão jurídica e decisões de LGPD)." });
    }
    if (opts.review && !this.runtime.reviewActionsEnabled) {
      throw new ForbiddenException({ code: "REVIEW_ACTIONS_DISABLED", message: "Aprovar e publicar análises está desabilitado (AI_ANALYSIS_REVIEW_ENABLED): não há autorização por processo no modelo atual." });
    }
    await denyIfUnauthorized(this.pool, principal, capability, "process_analysis");
    structuredLog("info", "ai-analysis.request", { capability, method: req.method });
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
