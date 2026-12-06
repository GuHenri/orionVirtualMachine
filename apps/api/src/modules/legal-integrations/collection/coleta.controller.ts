import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import { structuredLog } from "@juridico-ia/observability";
import type { Principal } from "@juridico-ia/security";
import type { Request, Response } from "express";
import type pg from "pg";
import { z } from "zod";
import { withTenantTx } from "../../../database/pool";
import { denyIfUnauthorized, resolvePrincipal } from "../../platform/authorization/authorization.service";
import { IdentityService } from "../../platform/identity/identity.service";
import type { LabConfig } from "../lab.config";
import type { CollectionRuntimeConfig } from "./collection.config";
import { CollectionRunsRepository, listItemsSchema, startRunSchema } from "./collection-runs.repository";

const COOKIE = "jid";
const CSRF = "jcsrf";
const uuid = z.string().uuid();

/**
 * Coleta Processual assíncrona (DJEN -> DataJud). Endpoints novos e aditivos: criam e acompanham execuções, que o
 * worker processa em segundo plano. Nenhum deles chama fonte externa, então respondem em milissegundos e o limite
 * de 150 s do BFF deixa de importar. Desligados por padrão (`COLLECTION_ENABLED=true`).
 *
 * Acesso: sessão + capability `matter:manage` (advogado e administrador do escritório). O tenant sai da sessão.
 * Respostas nunca trazem a OAB consultada nem o conteúdo guardado dos processos.
 */
@Controller("lab/coleta")
export class CollectionController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject("PG_POOL") private readonly pool: pg.Pool,
    @Inject("LAB_CONFIG") private readonly lab: LabConfig,
    @Inject("COLLECTION_RUNTIME") private readonly runtime: CollectionRuntimeConfig,
    @Inject(CollectionRunsRepository) private readonly runs: CollectionRunsRepository,
  ) {}

  @Post()
  async iniciar(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const principal = await this.guard(req, { csrf: true });
    const parsed = startRunSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException({ code: "VALIDATION_ERROR", message: parsed.error.issues.map((i) => i.message).join("; ") });
    }
    const { run, reused } = await this.runs.start(principal, parsed.data);
    structuredLog("info", "collection.run.requested", { runId: run.id, mode: run.modo, reused });
    res.status(reused ? 200 : 202);
    return { run, reutilizada: reused };
  }

  @Get(":id")
  async consultar(@Param("id") id: string, @Req() req: Request) {
    const principal = await this.guard(req, { csrf: false });
    const run = await this.runs.get(principal.tenantId, this.runId(id));
    if (!run) throw this.notFound();
    return { run };
  }

  @Get(":id/itens")
  async itens(@Param("id") id: string, @Query() query: unknown, @Req() req: Request) {
    const principal = await this.guard(req, { csrf: false });
    const parsed = listItemsSchema.safeParse(query ?? {});
    if (!parsed.success) {
      throw new BadRequestException({ code: "VALIDATION_ERROR", message: parsed.error.issues.map((i) => i.message).join("; ") });
    }
    const page = await this.runs.items(principal.tenantId, this.runId(id), parsed.data);
    if (!page) throw this.notFound();
    return page;
  }

  @Post(":id/retomar")
  async retomar(@Param("id") id: string, @Req() req: Request) {
    const principal = await this.guard(req, { csrf: true });
    const result = await this.runs.resume(principal, this.runId(id));
    if (result === "NOT_FOUND") throw this.notFound();
    if (result === "NOT_RESUMABLE") {
      throw new HttpException({ code: "NOT_RESUMABLE", message: "Só execuções pausadas podem ser retomadas; para reconsultar lacunas, inicie uma coleta incremental." }, 409);
    }
    return result;
  }

  private runId(raw: string): string {
    const parsed = uuid.safeParse(raw);
    if (!parsed.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Identificador de execução inválido." });
    return parsed.data;
  }

  private notFound(): NotFoundException {
    return new NotFoundException({ code: "NOT_FOUND", message: "Execução não encontrada." });
  }

  private async guard(req: Request, opts: { csrf: boolean }): Promise<Principal> {
    const principal = await this.requirePrincipal(req);
    if (opts.csrf) {
      const cookie = req.cookies?.[CSRF];
      const header = req.header("x-csrf-token");
      if (!cookie || !header || cookie !== header) throw new ForbiddenException({ code: "CSRF", message: "CSRF inválido" });
    }
    if (!this.lab.enabled) {
      throw new ForbiddenException({ code: "LAB_DISABLED", message: "Laboratório de integrações desabilitado (defina LEGAL_LAB_ENABLED=true no ambiente da API)." });
    }
    if (!this.runtime.apiEnabled) {
      throw new ForbiddenException({ code: "COLLECTION_DISABLED", message: "Coleta processual desabilitada (COLLECTION_ENABLED=true liga, após aprovada a política de retenção)." });
    }
    await denyIfUnauthorized(this.pool, principal, "matter:manage", "collection_run");
    return principal;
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
