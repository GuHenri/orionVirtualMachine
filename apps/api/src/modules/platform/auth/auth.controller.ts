import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, Inject, Post, Req, Res } from "@nestjs/common";
import {
  emailOnlySchema,
  globalLoginSchema,
  registerConfirmSchema,
  registerStartSchema,
  resetPasswordSchema,
  selectWorkspaceSchema,
  tokenOnlySchema,
  DECLARATION_TEXT,
  DECLARATION_VERSION,
  DECLARED_NOTICE,
  DECLARED_RESTRICTIONS,
  DISCOVERY_NOTICE,
} from "@juridico-ia/contracts";
import { structuredLog } from "@juridico-ia/observability";
import type { Request, Response } from "express";
import { randomBytes } from "node:crypto";
import type pg from "pg";
import type { z } from "zod";
import { withTenantTx } from "../../../database/pool";
import { DeadlinesAutomationService } from "../../deadlines-automation/automation.service";
import type { AutomationRuntimeConfig } from "../../deadlines-automation/automation.config";
import { IdentityService } from "../identity/identity.service";
import { AuthGuard, clearSessionCookies, COOKIE, DRAFT, setSessionCookies } from "./auth-guard";
import type { AuthRuntimeConfig } from "./auth.config";
import { AuthService } from "./auth.service";
import type { RateLimiter } from "./rate-limiter";

const MIN = 60_000;
const HOUR = 60 * MIN;

/**
 * Cadastro, login global, e-mail, recuperação de senha, escolha de escritório e onboarding. Cada resposta de entrada
 * (entrar, cadastrar, reenviar, recuperar) é a mesma exista ou não a conta, e tudo é limitado por IP e por e-mail.
 * O tenant sai sempre da sessão. Nada aqui consulta DJEN/DataJud, exceto a referência de nome (desligada por padrão) e a
 * descoberta já existente, que continua sob as flags e capabilities próprias.
 */
@Controller("auth")
export class AuthController {
  constructor(
    @Inject("AUTH_SERVICE") private readonly auth: AuthService,
    @Inject("AUTH_GUARD") private readonly guard: AuthGuard,
    @Inject("AUTH_CONFIG") private readonly cfg: AuthRuntimeConfig,
    @Inject("RATE_LIMITER") private readonly limiter: RateLimiter,
    @Inject("COOKIE_SECURE") private readonly cookieSecure: boolean,
    @Inject("PG_POOL") private readonly pool: pg.Pool,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(DeadlinesAutomationService) private readonly automation: DeadlinesAutomationService,
    @Inject("AUTOMATION_RUNTIME") private readonly automationRuntime: AutomationRuntimeConfig,
  ) {}

  // ───────────── cadastro ─────────────

  @Post("cadastro")
  @HttpCode(200)
  async register(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = this.parse(registerStartSchema, body);
    this.limit(res, "reg-ip", this.ip(req), 10, HOUR);
    this.limit(res, "reg-email", input.email, 5, HOUR);
    const draft = await this.auth.startRegistration(input);
    res.cookie(DRAFT, draft.draftToken, { httpOnly: true, sameSite: "strict", secure: this.cookieSecure, path: "/", maxAge: this.cfg.draftTtlMs });
    return { ...draft.view, expiraEm: draft.expiresAt.toISOString(), textoDaDeclaracao: DECLARATION_TEXT, versaoDoTexto: DECLARATION_VERSION, avisoDeBusca: DISCOVERY_NOTICE };
  }

  @Post("cadastro/confirmar")
  @HttpCode(202)
  async confirmRegister(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = this.parse(registerConfirmSchema, body);
    this.limit(res, "regc-ip", this.ip(req), 10, HOUR);
    const draft = req.cookies?.[DRAFT];
    if (typeof draft !== "string" || draft.length < 20) throw new BadRequestException({ code: "DRAFT_INVALID", message: "O cadastro expirou. Preencha os dados novamente." });
    await this.auth.confirmRegistration(draft, input.versaoTexto);
    res.clearCookie(DRAFT, { path: "/" });
    return { proximoPasso: "VERIFICAR_EMAIL", mensagem: "Se os dados estiverem corretos, enviamos um e-mail de confirmação." };
  }

  /** "Não sou essa pessoa": descarta o rascunho (nada é persistido além dele). */
  @Post("cadastro/cancelar")
  @HttpCode(204)
  async cancelRegister(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const draft = req.cookies?.[DRAFT];
    if (typeof draft === "string" && draft.length >= 20) await this.auth.cancelRegistration(draft);
    res.clearCookie(DRAFT, { path: "/" });
  }

  // ───────────── login, logout, escolha de escritório ─────────────

  @Post("entrar")
  @HttpCode(200)
  async signIn(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = this.parse(globalLoginSchema, body);
    this.limit(res, "login-ip", this.ip(req), 30, 10 * MIN);
    this.limit(res, "login-email", input.email, 10, 10 * MIN);
    try {
      const out = await this.auth.login(input.email, input.password);
      setSessionCookies(res, out.token, randomBytes(24).toString("hex"), this.cookieSecure);
      return out.kind === "TENANT" ? { escopo: "TENANT", onboardingEstado: out.state } : { escopo: "IDENTITY", proximoPasso: "ESCOLHER_ESCRITORIO" };
    } catch (err) {
      if ((err as { code?: string }).code === "INVALID_CREDENTIALS") {
        structuredLog("warn", "auth.login_failed", {});
        throw new HttpException({ code: "INVALID_CREDENTIALS", message: "E-mail ou senha incorretos." }, HttpStatus.UNAUTHORIZED);
      }
      throw err;
    }
  }

  @Post("sair")
  @HttpCode(204)
  async signOut(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // Double-submit como nas demais mutações: outro site não encerra a sessão do usuário (o LogoutButton já envia o token).
    this.guard.assertCsrf(req);
    await this.identity.revokeToken(req.cookies?.[COOKIE]);
    clearSessionCookies(res);
  }

  @Post("escritorios/selecionar")
  @HttpCode(200)
  async selectWorkspace(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const session = await this.guard.identitySession(req);
    this.guard.assertCsrf(req);
    const input = this.parse(selectWorkspaceSchema, body);
    const out = await this.auth.selectWorkspace(session.identityId, input.workspaceId, session.jti);
    setSessionCookies(res, out.token, randomBytes(24).toString("hex"), this.cookieSecure);
    return { escopo: "TENANT", onboardingEstado: await this.auth.stateOfUser(out.userId) };
  }

  @Get("sessao")
  async session(@Req() req: Request) {
    const s = await this.guard.anySession(req);
    if (s.kind === "IDENTITY") {
      const spaces = await this.auth.workspaces(s.identityId);
      return { escopo: "IDENTITY", onboardingEstado: await this.auth.stateOfIdentity(s.identityId), escritorios: spaces.map((w) => ({ id: w.membership_id, nome: w.tenant_name, perfil: w.profile_code })) };
    }
    const { principal } = await this.guard.tenant(req, { allowPending: true });
    // Nome e escritório (slug do tenant) para a casca da web, que deixa de depender do laboratório.
    const who = await withTenantTx(this.pool, principal.tenantId, async (c) => (await c.query<{ display_name: string; slug: string }>(`SELECT u.display_name, t.slug FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.id=$1`, [principal.userId])).rows[0]);
    const estado = await this.auth.stateOfUser(principal.userId);
    return { escopo: "TENANT", nome: who?.display_name ?? "", escritorio: who?.slug ?? null, perfil: principal.profileCode, capacidades: principal.capabilities, onboardingEstado: estado, nivelDeIdentidade: this.auth.levelOf(estado) };
  }

  // ───────────── e-mail e senha ─────────────

  @Post("verificar-email")
  @HttpCode(200)
  async verifyEmail(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = this.parse(tokenOnlySchema, body);
    this.limit(res, "verify-ip", this.ip(req), 30, HOUR);
    return this.tokenOutcome(await this.auth.verifyEmail(input.token), "E-mail confirmado.");
  }

  @Post("reenviar-confirmacao")
  @HttpCode(202)
  async resend(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = this.parse(emailOnlySchema, body);
    this.limit(res, "resend-ip", this.ip(req), 10, HOUR);
    this.limit(res, "resend-email", input.email, 3, HOUR);
    await this.auth.resendVerificationByEmail(input.email);
    return { mensagem: "Se houver um cadastro pendente para este e-mail, enviamos um novo link." };
  }

  @Post("recuperar-senha")
  @HttpCode(202)
  async forgot(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = this.parse(emailOnlySchema, body);
    this.limit(res, "forgot-ip", this.ip(req), 10, HOUR);
    this.limit(res, "forgot-email", input.email, 3, HOUR);
    await this.auth.requestPasswordReset(input.email);
    return { mensagem: "Se houver uma conta para este e-mail, enviamos as instruções." };
  }

  @Post("redefinir-senha")
  @HttpCode(200)
  async reset(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = this.parse(resetPasswordSchema, body);
    this.limit(res, "reset-ip", this.ip(req), 10, HOUR);
    return this.tokenOutcome(await this.auth.resetPassword(input.token, input.password), "Senha redefinida. Entre com a nova senha.");
  }

  // ───────────── onboarding (sessão com cadastro pendente) ─────────────

  @Get("onboarding")
  async onboarding(@Req() req: Request) {
    const { principal } = await this.guard.tenant(req, { allowPending: true });
    const identityId = await this.auth.identityOfUser(principal.userId);
    const estado = await this.auth.stateOfUser(principal.userId);
    return {
      estado,
      nivelDeIdentidade: this.auth.levelOf(estado),
      oab: identityId ? await this.auth.claimOf(identityId) : null,
      aviso: estado === "ACTIVE_DECLARED" ? DECLARED_NOTICE : "Sua conta está ativa com a inscrição OAB que você confirmou no cadastro.",
      restricoes: estado === "ACTIVE_DECLARED" ? DECLARED_RESTRICTIONS : [],
      avisoDeBusca: DISCOVERY_NOTICE,
    };
  }

  @Post("onboarding/reenviar-confirmacao")
  @HttpCode(202)
  async resendOnboarding(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { principal } = await this.guard.tenant(req, { allowPending: true });
    this.guard.assertCsrf(req);
    this.limit(res, "resend-user", principal.userId, 3, HOUR);
    const identityId = await this.auth.identityOfUser(principal.userId);
    if (identityId) await this.auth.resendVerificationForIdentity(identityId);
    return { mensagem: "Se o e-mail ainda não foi confirmado, enviamos um novo link." };
  }

  /**
   * Integração com a descoberta EXISTENTE (módulo não alterado). Vale para conta ativa (nome da OAB confirmado no cadastro ou verificada) e
   * para o perfil restrito: a descoberta traz só dados públicos e NÃO concede capability alguma (as capabilities vêm do perfil, D-040).
   * `automatico: true` (primeira visita autenticada) é idempotente: se já houve execução, não inicia outra. Continua sob as flags do módulo,
   * CSRF, limite de uso e uma execução ativa por escritório. Contas pendentes/rejeitadas não passam (resolvePrincipal).
   */
  @Post("onboarding/descoberta")
  @HttpCode(202)
  async startDiscovery(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { principal } = await this.guard.tenant(req);
    this.guard.assertCsrf(req);
    const auto = typeof body === "object" && body !== null && (body as { automatico?: unknown }).automatico === true;
    if (!this.automationRuntime.enabled || !this.automationRuntime.prerequisitesMet) {
      throw new ForbiddenException({ code: "AUTOMATION_DISABLED", message: "Consulta automática desabilitada (PRAZOS_AUTOMATION_ENABLED e pré-requisitos do módulo)." });
    }
    const identityId = await this.auth.identityOfUser(principal.userId);
    const cipher = identityId ? await this.auth.activeClaimCipher(identityId) : null;
    if (!cipher) throw new ForbiddenException({ code: "NO_ACTIVE_OAB", message: "Não há inscrição OAB ativa para esta conta." });
    if (auto) {
      // Idempotente, salvo execução INTERROMPIDA por reinício da API: essa nunca termina sozinha, então a visita seguinte retoma a busca.
      const previous = (await this.automation.list(principal)).itens[0];
      if (previous && previous.status !== "INTERRUPTED") {
        res.status(HttpStatus.OK);
        return { iniciada: false, execucao: previous };
      }
    }
    this.limit(res, "discovery-user", principal.userId, 5, HOUR);
    const run = await this.automation.start(principal, this.auth.openVerifiedOab(cipher));
    structuredLog("info", "auth.discovery_started", { level: cipher.claim_status === "VERIFIED" ? "VERIFICADA" : "NOME_CONFIRMADO", automatico: auto });
    return { iniciada: true, execucao: run };
  }

  // ───────────── utilidades ─────────────

  private tokenOutcome(outcome: "OK" | "EXPIRED" | "USED" | "INVALID", okMessage: string) {
    if (outcome === "OK") return { mensagem: okMessage };
    const text = { EXPIRED: "O link expirou. Solicite um novo.", USED: "Este link já foi utilizado.", INVALID: "Link inválido." }[outcome];
    throw new BadRequestException({ code: `TOKEN_${outcome}`, message: text });
  }

  private parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
    const p = schema.safeParse(value ?? {});
    if (!p.success) throw new BadRequestException({ code: "VALIDATION_ERROR", message: p.error.issues.map((i) => i.message).join("; ") });
    return p.data;
  }

  private ip(req: Request): string {
    if (this.cfg.trustForwardedFor) {
      const fwd = req.header("x-forwarded-for")?.split(",")[0]?.trim();
      if (fwd) return fwd;
    }
    return req.ip ?? "unknown";
  }

  private limit(res: Response, scope: string, id: string, max: number, windowMs: number): void {
    const retry = this.limiter.hit(scope, id, max, windowMs);
    if (retry !== null) {
      res.setHeader("Retry-After", String(retry));
      throw new HttpException({ code: "RATE_LIMITED", message: "Muitas tentativas. Aguarde e tente novamente.", retryAfterSeconds: retry }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
