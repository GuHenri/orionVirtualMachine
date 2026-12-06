import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { structuredLog } from "@juridico-ia/observability";
import type { Principal } from "@juridico-ia/security";
import type { Request } from "express";
import type pg from "pg";
import { withTenantTx } from "../../database/pool";
import { resolvePrincipal } from "../platform/authorization/authorization.service";
import { IdentityService } from "../platform/identity/identity.service";
import { DatajudClient, LabInputError, LabNotConfiguredError } from "./datajud.client";
import { DjenClient } from "./djen.client";
import { EvidenceNotFoundError, EvidenceStore } from "./evidence-explorer";
import { JurisprudenciaClient } from "./jurisprudencia.client";
import { buildMissions } from "./mission-control";
import type { LabConfig } from "./lab.config";
import type { UpstreamResult } from "./upstream-http";

const COOKIE = "jid";
const CSRF = "jcsrf";

/**
 * Laboratório de integrações jurídicas (prova de conceito, somente TJDFT).
 * Não persiste nada: as respostas são repassadas ao chamador. Antes de armazenar dados de
 * fontes públicas ou usá-los comercialmente, revisar os termos de uso de cada fonte.
 */
@Controller("lab")
export class LegalIntegrationsController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject("PG_POOL") private readonly pool: pg.Pool,
    @Inject("LAB_CONFIG") private readonly config: LabConfig,
    @Inject(DatajudClient) private readonly datajud: DatajudClient,
    @Inject(JurisprudenciaClient) private readonly jurisprudencia: JurisprudenciaClient,
    @Inject(DjenClient) private readonly djen: DjenClient,
    @Inject(EvidenceStore) private readonly evidence: EvidenceStore,
  ) {}

  /** Identificação da sessão para a barra lateral (nome, escritório e perfil). */
  @Get("sessao")
  async sessao(@Req() req: Request) {
    // Só identifica a sessão (nome, escritório, perfil): serve à barra lateral de qualquer conta, inclusive OAB autodeclarada.
    const principal = await this.guard(req, { csrf: false, verified: false });
    return { sessao: await this.sessionInfo(principal) };
  }

  /** Mission Control: missões derivadas das publicações já coletadas + identificação da sessão. */
  @Get("missoes")
  async missoes(@Req() req: Request) {
    const principal = await this.guard(req, { csrf: false });
    const { cross, djen } = this.readEvidence(() => this.evidence.load());
    return { sessao: await this.sessionInfo(principal), ...buildMissions(cross, djen) };
  }

  /** Explorador: lê somente os JSONs já coletados; não consulta nenhuma API externa. */
  @Get("explorador")
  async explorador(@Req() req: Request) {
    await this.guard(req, { csrf: false });
    return this.readEvidence(() => this.evidence.dataset());
  }

  @Get("explorador/processos/:numero")
  async exploradorProcesso(@Param("numero") numero: string, @Req() req: Request) {
    await this.guard(req, { csrf: false });
    const detail = await this.readEvidence(() => this.evidence.detail(numero));
    if (!detail) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Processo não consta nos dados coletados." });
    }
    return detail;
  }

  @Post("datajud/processo")
  @HttpCode(200)
  async datajudProcesso(@Body() body: { numeroProcesso?: unknown }, @Req() req: Request) {
    const principal = await this.guard(req);
    if (typeof body?.numeroProcesso !== "string") {
      throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Informe o número do processo (CNJ)." });
    }
    const result = await this.run(() => this.datajud.searchByNumber(body.numeroProcesso as string));
    this.log("datajud", principal, result.upstream, result.total);
    return result;
  }

  @Post("jurisprudencia/pesquisa")
  @HttpCode(200)
  async jurisprudenciaPesquisa(@Body() body: unknown, @Req() req: Request) {
    const principal = await this.guard(req);
    const result = await this.run(() => this.jurisprudencia.search(body));
    this.log("tjdft-jurisprudencia", principal, result.upstream, result.total);
    return result;
  }

  @Post("djen/comunicacoes")
  @HttpCode(200)
  async djenComunicacoes(@Body() body: unknown, @Req() req: Request) {
    const principal = await this.guard(req);
    const result = await this.run(() => this.djen.search(body));
    this.log("djen", principal, result.upstream, result.total);
    return result;
  }

  private async sessionInfo(principal: Principal) {
    const session = await withTenantTx(this.pool, principal.tenantId, async (client) => {
      const row = await client.query<{ display_name: string; slug: string }>(
        `SELECT u.display_name, t.slug FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.id = $1`,
        [principal.userId],
      );
      return row.rows[0];
    });
    return { nome: session?.display_name ?? null, escritorio: session?.slug ?? null, perfil: principal.profileCode };
  }

  private readEvidence<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (err instanceof EvidenceNotFoundError) {
        throw new NotFoundException({ code: err.code, message: err.message });
      }
      throw err;
    }
  }

  private async run<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof LabInputError) {
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      if (err instanceof LabNotConfiguredError) {
        throw new ServiceUnavailableException({ code: err.code, message: err.message });
      }
      throw err;
    }
  }

  /** Só metadados: o termo pesquisado e os dados judiciais não são registrados em log. */
  private log(source: string, principal: Principal, upstream: UpstreamResult, total: number | null) {
    structuredLog(upstream.failure ? "warn" : "info", "legal-lab.query", {
      source,
      userId: principal.userId,
      httpStatus: upstream.httpStatus,
      failure: upstream.failure?.code,
      durationMs: upstream.durationMs,
      attempts: upstream.attempts,
      total,
    });
  }

  /** CSRF é exigido nos POST (que acionam fontes externas); leituras GET locais dispensam. */
  /** `verified` (padrão): consultas externas e evidências GLOBAIS do laboratório só para identidade profissional verificada. */
  private async guard(req: Request, opts: { csrf: boolean; verified?: boolean } = { csrf: true }): Promise<Principal> {
    const principal = await this.requirePrincipal(req, opts.verified !== false);
    if (opts.csrf) {
      const cookie = req.cookies?.[CSRF];
      const header = req.header("x-csrf-token");
      if (!cookie || !header || cookie !== header) {
        throw new ForbiddenException({ code: "CSRF", message: "CSRF inválido" });
      }
    }
    if (!this.config.enabled) {
      throw new ForbiddenException({
        code: "LAB_DISABLED",
        message: "Laboratório de integrações desabilitado (defina LEGAL_LAB_ENABLED=true no ambiente da API).",
      });
    }
    return principal;
  }

  private async requirePrincipal(req: Request, requireVerified: boolean): Promise<Principal> {
    const token = req.cookies?.[COOKIE];
    if (!token) {
      throw new UnauthorizedException({ code: "UNAUTHENTICATED", message: "Sessão ausente" });
    }
    try {
      const claims = await this.identity.verifySession(token);
      return await withTenantTx(this.pool, claims.tenantId, (client) => resolvePrincipal(client, claims, { requireVerified }));
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw new UnauthorizedException({ code: "UNAUTHENTICATED", message: "Sessão inválida" });
    }
  }
}
