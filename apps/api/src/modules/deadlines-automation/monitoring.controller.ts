import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import type pg from "pg";
import { z } from "zod";
import type { AuthGuard } from "../platform/auth/auth-guard";
import { denyIfUnauthorized } from "../platform/authorization/authorization.service";
import { ProcessMonitoringService } from "./monitoring.service";

const readSchema = z.object({ ids: z.array(z.string().uuid()).max(50).optional() }).strict();

/**
 * Monitoramento contínuo de processos. O escritório e o usuário saem SEMPRE da sessão; todas as rotas exigem `representation:manage`
 * (a mesma da busca automática por OAB) e ligar/desligar/atualizar exigem CSRF. As respostas
 * trazem só estado, horários e avisos (número do processo e data da publicação): nunca OAB, nome ou teor. Caminhos de dois segmentos,
 * para não colidir com `GET /prazos/:id`.
 */
@Controller("prazos/monitoramento")
export class ProcessMonitoringController {
  constructor(
    @Inject("AUTH_GUARD") private readonly guard: AuthGuard,
    @Inject(ProcessMonitoringService) private readonly monitoring: ProcessMonitoringService,
    @Inject("PG_POOL") private readonly pool: pg.Pool,
  ) {}

  private async authorize(req: Request, csrf: boolean) {
    const { principal } = await this.guard.tenant(req);
    if (csrf) this.guard.assertCsrf(req);
    await denyIfUnauthorized(this.pool, principal, "representation:manage", "process_monitoring");
    return principal;
  }

  @Get("estado")
  async estado(@Req() req: Request) {
    return this.monitoring.status(await this.authorize(req, false));
  }

  @Post("ativar")
  @HttpCode(200)
  async ativar(@Req() req: Request) {
    return this.monitoring.enable(await this.authorize(req, true));
  }

  @Post("desativar")
  @HttpCode(200)
  async desativar(@Req() req: Request) {
    return this.monitoring.disable(await this.authorize(req, true));
  }

  /** Atualização manual: consulta o DJEN agora e prioriza o DataJud dos processos mais recentes (no máximo uma por minuto). */
  @Post("atualizar")
  @HttpCode(202)
  async atualizar(@Req() req: Request) {
    return this.monitoring.refreshNow(await this.authorize(req, true));
  }

  @Get("avisos")
  async avisos(@Req() req: Request) {
    return this.monitoring.notifications(await this.authorize(req, false));
  }

  @Post("avisos/lidos")
  @HttpCode(200)
  async lidos(@Body() body: unknown, @Req() req: Request) {
    const principal = await this.authorize(req, true);
    const parsed = readSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Pedido inválido." });
    return this.monitoring.markRead(principal, parsed.data.ids ?? null);
  }
}
