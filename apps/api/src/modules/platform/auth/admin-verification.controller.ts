import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { reviewerDecisionSchema, reviewerEvidenceSchema } from "@juridico-ia/contracts";
import type { Request } from "express";
import type { z } from "zod";
import { AuthGuard } from "./auth-guard";
import { AuthService } from "./auth.service";
import { VerificationService } from "./verification.service";

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Interface administrativa de verificação da titularidade (MVP). Revisor é papel de PLATAFORMA (tabela própria, provisionada
 * por script operacional), não capability de tenant. Não existe endpoint para se tornar revisor. Sem dados processuais.
 */
@Controller("admin/oab-verificacoes")
export class AdminVerificationController {
  constructor(
    @Inject("AUTH_GUARD") private readonly guard: AuthGuard,
    @Inject("AUTH_SERVICE") private readonly auth: AuthService,
    @Inject("VERIFICATION_SERVICE") private readonly verification: VerificationService,
  ) {}

  @Get()
  async list(@Req() req: Request) {
    return this.verification.list(await this.reviewer(req));
  }

  @Get(":id")
  async detail(@Req() req: Request, @Param("id") id: string) {
    return this.verification.detail(await this.reviewer(req), this.uuid(id));
  }

  @Post(":id/evidencias")
  @HttpCode(201)
  async evidence(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const reviewer = await this.reviewer(req);
    this.guard.assertCsrf(req);
    return this.verification.addEvidence(reviewer, this.uuid(id), this.parse(reviewerEvidenceSchema, body));
  }

  @Post(":id/decisao")
  @HttpCode(200)
  async decide(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const reviewer = await this.reviewer(req);
    this.guard.assertCsrf(req);
    return this.verification.decide(reviewer, this.uuid(id), this.parse(reviewerDecisionSchema, body));
  }

  /** Sessão de tenant válida + identidade com papel de revisor ativo; qualquer outra: 403 (não redireciona ao login). */
  private async reviewer(req: Request): Promise<string> {
    const { principal } = await this.guard.tenant(req);
    const identityId = await this.auth.identityOfUser(principal.userId);
    if (!identityId || !(await this.verification.isReviewer(identityId))) throw new ForbiddenException({ code: "ACCESS_DENIED", message: "Acesso restrito" });
    return identityId;
  }

  private uuid(id: string): string {
    if (!UUID.test(id)) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Identificador inválido." });
    return id;
  }

  private parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
    const p = schema.safeParse(value ?? {});
    if (!p.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: p.error.issues.map((i) => i.message).join("; ") });
    return p.data;
  }
}
