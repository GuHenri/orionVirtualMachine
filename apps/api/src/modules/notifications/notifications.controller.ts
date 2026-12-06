import { BadRequestException, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import type { AuthGuard } from "../platform/auth/auth-guard";
import type { NotificationsService } from "./notifications.service";

const uuid = z.string().uuid();
const listQuery = z.object({
  naoLidas: z.enum(["0", "1"]).optional(),
  limite: z.coerce.number().int().min(1).max(100).optional(),
});

/**
 * Caixa de entrada de notificações (ADR 017). Qualquer sessão de escritório lê a PRÓPRIA caixa; o tenant e o usuário
 * saem sempre da sessão. Escrita (marcar como lida) exige CSRF.
 */
@Controller("notificacoes")
export class NotificationsController {
  constructor(
    @Inject("AUTH_GUARD") private readonly guard: AuthGuard,
    @Inject("NOTIFICATIONS_SERVICE") private readonly service: NotificationsService,
  ) {}

  @Get()
  async list(@Query() query: unknown, @Req() req: Request) {
    const { principal } = await this.guard.tenant(req);
    const q = listQuery.safeParse(query);
    if (!q.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Parâmetros inválidos" });
    return this.service.list(principal, { onlyUnread: q.data.naoLidas === "1", limit: q.data.limite ?? 50 });
  }

  @Get("contagem")
  async count(@Req() req: Request) {
    const { principal } = await this.guard.tenant(req);
    return this.service.count(principal);
  }

  @Post("lidas")
  @HttpCode(200)
  async markAll(@Req() req: Request) {
    this.guard.assertCsrf(req);
    const { principal } = await this.guard.tenant(req);
    return this.service.markAllRead(principal);
  }

  @Post(":id/lida")
  @HttpCode(200)
  async markRead(@Param("id") id: string, @Req() req: Request) {
    this.guard.assertCsrf(req);
    const { principal } = await this.guard.tenant(req);
    if (!uuid.safeParse(id).success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Identificador inválido" });
    return this.service.markRead(principal, id);
  }
}
