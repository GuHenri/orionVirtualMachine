import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import pg from "pg";
import { SignJWT } from "jose";
import { hash } from "bcryptjs";
import type { INestApplication } from "@nestjs/common";
import { DECLARED_LAWYER_CAPABILITIES, RESTRICTED_FOR_DECLARED } from "@juridico-ia/contracts";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { grantReviewer } from "../src/database/provision-reviewer";
import type { DevMailer } from "../src/modules/platform/auth/mailer";
import type { OabRegistryLookup } from "../src/modules/platform/auth/oab-registry";
import { DeadlinesAutomationService } from "../src/modules/deadlines-automation/automation.service";
import { createTestApp } from "./create-app";
import { fixtures, ids, seedSyntheticTenants, SYNTHETIC_PASSWORD } from "./fixtures";
/* SECRET_SCAN_ALLOW_SYNTHETIC_BEGIN */

/**
 * Cadastro, login global, e-mail, recuperação de senha, sessões revogáveis e verificação independente da OAB.
 * 100% sintético: PostgreSQL descartável, e-mail em memória e consulta da OAB simulada (nenhuma consulta externa).
 */
const OAB = "76543";
const OAB_NAME = "ADVOGADA FICTICIA DA SILVA";
const NEW_PASSWORD = "Outra-Senha-Sintetica-9";
const cookieHeader = (sc: string[] | string | undefined) =>
  (Array.isArray(sc) ? sc : [sc ?? ""]).map((c) => c.split(";")[0] ?? "").filter((c) => !/^[a-z]+=$/.test(c)).join("; ");
const csrfFrom = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc.join(";") : (sc ?? "")).match(/jcsrf=([^;]+)/)?.[1] ?? "";
const tokenFrom = (link: string | undefined) => new URL(link ?? "http://x").searchParams.get("token") ?? "";

type Sess = { cookie: string; csrf: string };

describe("cadastro, login e verificação da OAB", () => {
  let db: ScratchDb;
  let app: INestApplication;
  let owner: pg.Client;
  let appPool: pg.Pool;
  let mailer: DevMailer;
  let lookup: OabRegistryLookup;
  let ipSeq = 10;
  const secret = new TextEncoder().encode("test-session-secret-min-32-chars!!");
  const http = () => request(app.getHttpServer());
  const nextIp = () => `10.1.0.${(ipSeq += 1)}`;
  const mails = (to: string, kind?: string) => mailer.sent.filter((m) => m.to === to && (!kind || m.kind === kind));
  const lastLink = (to: string, kind: string) => mails(to, kind).at(-1)?.link;

  const foundLookup = (name: string | null = OAB_NAME) =>
    vi.spyOn(lookup, "lookup").mockResolvedValue(name ? { status: "FOUND", name, source: "DJEN_REFERENCE" } : { status: "UNAVAILABLE" });

  /** Cadastro completo (tela 1 + tela 2). Devolve o e-mail. */
  async function signUp(email: string, opts: { oab?: string; ip?: string; name?: string | null } = {}) {
    const ip = opts.ip ?? nextIp();
    foundLookup(opts.name === undefined ? OAB_NAME : opts.name);
    const first = await http().post("/v1/auth/cadastro").set("x-forwarded-for", ip).send({ email, numeroOab: opts.oab ?? OAB, uf: "df", password: SYNTHETIC_PASSWORD });
    expect(first.status).toBe(200);
    const jar = cookieHeader(first.headers["set-cookie"]);
    const second = await http().post("/v1/auth/cadastro/confirmar").set("x-forwarded-for", ip).set("Cookie", jar).send({ declaracao: true, versaoTexto: first.body.versaoDoTexto });
    expect(second.status).toBe(202);
    return { first, second, email };
  }

  async function signIn(email: string, password = SYNTHETIC_PASSWORD, ip = nextIp()): Promise<{ res: request.Response; s: Sess }> {
    const res = await http().post("/v1/auth/entrar").set("x-forwarded-for", ip).send({ email, password });
    return { res, s: { cookie: cookieHeader(res.headers["set-cookie"]), csrf: csrfFrom(res.headers["set-cookie"]) } };
  }
  const get = (path: string, s: Sess) => http().get(path).set("Cookie", s.cookie);
  const post = (path: string, s: Sess, body: unknown = {}) => http().post(path).set("Cookie", s.cookie).set("x-csrf-token", s.csrf).send(body as object);
  const verify = async (email: string) => {
    const r = await http().post("/v1/auth/verificar-email").set("x-forwarded-for", nextIp()).send({ token: tokenFrom(lastLink(email, "EMAIL_VERIFICATION")) });
    expect(r.status).toBe(200);
  };
  const claimOf = async (email: string) =>
    (await owner.query(`SELECT c.* FROM oab_claims c JOIN identities i ON i.id=c.identity_id WHERE i.email_normalized=$1 ORDER BY c.created_at DESC LIMIT 1`, [email])).rows[0];

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    await seedSyntheticTenants(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    appPool = new pg.Pool({ connectionString: db.appUrl });
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = db.ownerUrl;
    process.env.DATABASE_APP_URL = db.appUrl;
    process.env.WORKER_DATABASE_URL = db.workerUrl;
    process.env.SESSION_SECRET = "test-session-secret-min-32-chars!!";
    process.env.ADVOCATE_ID_KEYRING = JSON.stringify({ active: "k1", keys: { k1: randomBytes(32).toString("base64") }, revoked: [] });
    process.env.COOKIE_SECURE = "false";
    process.env.WEB_ORIGIN = "http://127.0.0.1:3000";
    process.env.AUTH_BCRYPT_COST = "4";
    process.env.AUTH_TRUST_FORWARDED_FOR = "true";
    app = await createTestApp();
    mailer = app.get("MAILER");
    lookup = app.get("OAB_LOOKUP");
  }, 120_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
    await appPool?.end();
    await owner?.end();
    if (db) await db.stop();
  });

  // ───────────── cadastro ─────────────

  it("valida o cadastro: e-mail, OAB, UF e senha; campos extras são recusados", async () => {
    const base = { email: "valido@example.test", numeroOab: OAB, uf: "DF", password: SYNTHETIC_PASSWORD };
    for (const bad of [{ email: "nao-e-email" }, { numeroOab: "12ab" }, { numeroOab: "" }, { uf: "XX" }, { password: "curta" }, { password: "valido@example.test" }, { nome: "Fulana" }]) {
      const r = await http().post("/v1/auth/cadastro").set("x-forwarded-for", nextIp()).send({ ...base, ...bad });
      expect(r.status, JSON.stringify(bad)).toBe(400);
      expect(r.body.code).toBe("VALIDATION_ERROR");
    }
  });

  it("tela 2 mostra o nome de REFERÊNCIA com a origem, sem apresentá-lo como validação oficial; declaração fica como indício", async () => {
    const email = "titular.um@example.test";
    const { first } = await signUp(email);
    expect(first.body).toMatchObject({ estado: "ENCONTRADO", nome: OAB_NAME, origemNome: "DJEN_REFERENCE", oab: { numero: OAB, uf: "DF" } });
    expect(first.body.aviso).toMatch(/referência provisória/i);
    expect(first.body.aviso).toMatch(/não é a validação oficial/i);
    expect(first.body.avisoDeBusca).toMatch(/buscará automaticamente publicações e informações processuais públicas/);
    expect(first.body.textoDaDeclaracao).toBe("Declaro que sou o titular da inscrição OAB apresentada acima.");
    expect(JSON.stringify(first.body)).not.toContain(SYNTHETIC_PASSWORD);
    expect(String(first.headers["set-cookie"])).toMatch(/jdraft=[^;]+; .*HttpOnly.*SameSite=Strict/i);

    const claim = await claimOf(email);
    expect(claim.status).toBe("PENDING_IDENTITY_VERIFICATION");
    expect(claim.name_source).toBe("DJEN_REFERENCE");
    expect(claim.oab_ciphertext).not.toContain(OAB);
    const decl = (await owner.query(`SELECT * FROM oab_declarations WHERE claim_id=$1`, [claim.id])).rows[0];
    expect(decl).toMatchObject({ text_version: "2026-11-v1", proves_ownership: false });
    expect(decl.declared_at).toBeInstanceOf(Date);
  });

  it("a conta nasce SEM capabilities, em espaço individual, e sem segredo em texto puro", async () => {
    const email = "titular.dois@example.test";
    await signUp(email);
    const row = (
      await owner.query(
        `SELECT i.password_hash, i.onboarding_required, i.email_verified_at, u.password_hash AS user_hash, u.tenant_id, p.code,
                (SELECT count(*)::int FROM profile_capabilities pc WHERE pc.profile_id = p.id) AS caps, t.name
         FROM identities i JOIN users u ON u.identity_id=i.id JOIN memberships m ON m.user_id=u.id JOIN access_profiles p ON p.id=m.profile_id JOIN tenants t ON t.id=u.tenant_id
         WHERE i.email_normalized=$1`,
        [email],
      )
    ).rows[0];
    expect(row).toMatchObject({ code: "onboarding_pending", caps: 0, name: "Espaço individual", onboarding_required: true, email_verified_at: null, user_hash: "!" });
    expect(row.password_hash).toMatch(/^\$2[aby]\$/);
    const token = tokenFrom(lastLink(email, "EMAIL_VERIFICATION"));
    expect(token.length).toBeGreaterThan(30);
    const stored = (await owner.query(`SELECT token_hash FROM auth_tokens`)).rows.map((r) => r.token_hash);
    expect(stored).not.toContain(token);
    expect(stored.every((h) => /^[0-9a-f]{64}$/.test(h))).toBe(true);
    const dump = JSON.stringify((await owner.query(`SELECT * FROM oab_claims`)).rows) + JSON.stringify((await owner.query(`SELECT * FROM audit_events`)).rows);
    expect(dump).not.toContain(`"${OAB}"`);
    // perfil declared_lawyer existe com EXATAMENTE as capabilities do contrato (e nenhuma restrita), mas ainda NÃO está atribuído
    const declared = (await owner.query(`SELECT array_agg(pc.capability ORDER BY pc.capability) AS caps FROM access_profiles p JOIN profile_capabilities pc ON pc.profile_id=p.id WHERE p.code='declared_lawyer' AND p.tenant_id=$1`, [row.tenant_id])).rows[0];
    expect(declared.caps).toEqual([...DECLARED_LAWYER_CAPABILITIES].sort());
    expect(declared.caps.filter((c: string) => (RESTRICTED_FOR_DECLARED as readonly string[]).includes(c))).toEqual([]);
    expect((await owner.query(`SELECT count(*)::int AS n FROM memberships m JOIN access_profiles p ON p.id=m.profile_id WHERE p.code='declared_lawyer'`)).rows[0].n).toBe(0);
    // perfil solo_lawyer existe no espaço, mas NÃO está atribuído a ninguém
    const solo = (await owner.query(`SELECT count(*)::int AS n FROM memberships m JOIN access_profiles p ON p.id=m.profile_id WHERE p.code='solo_lawyer'`)).rows[0];
    expect(solo.n).toBe(0);
  });

  it("OAB sem fonte confiável: estado pendente, sem inventar nome; 'Não sou essa pessoa' descarta o rascunho", async () => {
    const ip = nextIp();
    foundLookup(null);
    const first = await http().post("/v1/auth/cadastro").set("x-forwarded-for", ip).send({ email: "sem.fonte@example.test", numeroOab: OAB, uf: "DF", password: SYNTHETIC_PASSWORD });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ estado: "INDISPONIVEL", nome: null, origemNome: null });
    expect(first.body.aviso).toMatch(/nenhuma informação foi inventada/i);
    const jar = cookieHeader(first.headers["set-cookie"]);
    await http().post("/v1/auth/cadastro/cancelar").set("Cookie", jar).expect(204);
    const after = await http().post("/v1/auth/cadastro/confirmar").set("x-forwarded-for", ip).set("Cookie", jar).send({ declaracao: true, versaoTexto: "2026-11-v1" });
    expect(after.status).toBe(400);
    expect(after.body.code).toBe("DRAFT_INVALID");
    expect((await owner.query(`SELECT 1 FROM identities WHERE email_normalized='sem.fonte@example.test'`)).rowCount).toBe(0);

    await signUp("sem.fonte.2@example.test", { name: null });
    expect(await claimOf("sem.fonte.2@example.test")).toMatchObject({ reference_name: null, name_source: "NONE" });
  });

  it("a declaração é obrigatória, com a versão do texto; rascunho expirado é recusado", async () => {
    const ip = nextIp();
    foundLookup();
    const first = await http().post("/v1/auth/cadastro").set("x-forwarded-for", ip).send({ email: "decl@example.test", numeroOab: OAB, uf: "DF", password: SYNTHETIC_PASSWORD });
    const jar = cookieHeader(first.headers["set-cookie"]);
    expect((await http().post("/v1/auth/cadastro/confirmar").set("x-forwarded-for", ip).set("Cookie", jar).send({ declaracao: false, versaoTexto: "2026-11-v1" })).status).toBe(400);
    expect((await http().post("/v1/auth/cadastro/confirmar").set("x-forwarded-for", ip).set("Cookie", jar).send({ declaracao: true, versaoTexto: "antiga" })).status).toBe(400);
    expect((await http().post("/v1/auth/cadastro/confirmar").set("x-forwarded-for", ip).send({ declaracao: true, versaoTexto: "2026-11-v1" })).status).toBe(400);
    await owner.query(`UPDATE signup_drafts SET expires_at = now() - interval '1 minute'`);
    const late = await http().post("/v1/auth/cadastro/confirmar").set("x-forwarded-for", ip).set("Cookie", jar).send({ declaracao: true, versaoTexto: "2026-11-v1" });
    expect(late.body.code).toBe("DRAFT_INVALID");
  });

  it("e-mail já cadastrado: mesma resposta, nenhuma conta nova e aviso só na caixa de entrada (sem enumeração)", async () => {
    const email = "titular.um@example.test";
    const before = (await owner.query(`SELECT count(*)::int AS n FROM identities`)).rows[0].n;
    const { first, second } = await signUp(email);
    expect(second.body.proximoPasso).toBe("VERIFICAR_EMAIL");
    expect(first.status).toBe(200);
    expect((await owner.query(`SELECT count(*)::int AS n FROM identities`)).rows[0].n).toBe(before);
    expect(mails(email, "SIGNUP_ATTEMPT_EXISTING").length).toBe(1);
  });

  it("limita o cadastro por e-mail e por IP", async () => {
    const ip = "10.9.9.9";
    foundLookup();
    const codes: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      codes.push((await http().post("/v1/auth/cadastro").set("x-forwarded-for", ip).send({ email: "forca.bruta@example.test", numeroOab: OAB, uf: "DF", password: SYNTHETIC_PASSWORD })).status);
    }
    expect(codes.slice(0, 5).every((c) => c === 200)).toBe(true);
    expect(codes[5]).toBe(429);
  });

  // ───────────── e-mail ─────────────

  it("conta com e-mail não confirmado: entra só no onboarding; recursos protegidos respondem 403 IDENTITY_NOT_VERIFIED", async () => {
    const email = "titular.um@example.test";
    const { res, s } = await signIn(email);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ escopo: "TENANT", onboardingEstado: "EMAIL_UNVERIFIED" });
    expect(String(res.headers["set-cookie"])).toMatch(/jid=[^;]+; .*HttpOnly/i);
    for (const path of ["/v1/me", "/v1/lab/sessao", "/v1/prazos/calendario", "/v1/audit"]) {
      const r = await get(path, s);
      expect(r.status, path).toBe(403);
      expect(r.body.code, path).toBe("IDENTITY_NOT_VERIFIED");
    }
    const ses = await get("/v1/auth/sessao", s);
    expect(ses.body).toMatchObject({ escopo: "TENANT", onboardingEstado: "EMAIL_UNVERIFIED", capacidades: [] });
    expect((await get("/v1/auth/onboarding", s)).body.oab.declaracao.comprovaTitularidade).toBe(false);
  });

  it("confirma o e-mail com token de uso único; reutilização, link inválido e link expirado são tratados", async () => {
    const email = "titular.um@example.test";
    const token = tokenFrom(lastLink(email, "EMAIL_VERIFICATION"));
    const ip = nextIp();
    const ok = await http().post("/v1/auth/verificar-email").set("x-forwarded-for", ip).send({ token });
    expect(ok.status).toBe(200);
    const again = await http().post("/v1/auth/verificar-email").set("x-forwarded-for", ip).send({ token });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe("TOKEN_USED");
    const invalid = await http().post("/v1/auth/verificar-email").set("x-forwarded-for", ip).send({ token: randomBytes(32).toString("base64url") });
    expect(invalid.body.code).toBe("TOKEN_INVALID");
    expect((await http().post("/v1/auth/verificar-email").set("x-forwarded-for", ip).send({ token: "x" })).status).toBe(400);

    // expirado
    const e2 = "titular.dois@example.test";
    await http().post("/v1/auth/reenviar-confirmacao").set("x-forwarded-for", nextIp()).send({ email: e2 }).expect(202);
    const old = tokenFrom(mails(e2, "EMAIL_VERIFICATION").at(-2)?.link);
    const fresh = tokenFrom(lastLink(e2, "EMAIL_VERIFICATION"));
    expect((await http().post("/v1/auth/verificar-email").set("x-forwarded-for", ip).send({ token: old })).body.code).toBe("TOKEN_USED"); // o reenvio invalida o anterior
    await owner.query(`UPDATE auth_tokens SET expires_at = now() - interval '1 minute' WHERE consumed_at IS NULL`);
    expect((await http().post("/v1/auth/verificar-email").set("x-forwarded-for", ip).send({ token: fresh })).body.code).toBe("TOKEN_EXPIRED");
  });

  it("reenvio de confirmação: resposta igual para conta existente e inexistente, com limite por e-mail", async () => {
    const ip = nextIp();
    const a = await http().post("/v1/auth/reenviar-confirmacao").set("x-forwarded-for", ip).send({ email: "titular.dois@example.test" });
    const b = await http().post("/v1/auth/reenviar-confirmacao").set("x-forwarded-for", ip).send({ email: "ninguem@example.test" });
    expect(a.status).toBe(202);
    expect(b.status).toBe(202);
    expect(a.body).toEqual(b.body);
    expect(mails("ninguem@example.test").length).toBe(0);
    const email = "reenvio.limite@example.test";
    const codes: number[] = [];
    for (let i = 0; i < 4; i += 1) codes.push((await http().post("/v1/auth/reenviar-confirmacao").set("x-forwarded-for", nextIp()).send({ email })).status);
    expect(codes).toEqual([202, 202, 202, 429]);
  });

  // ───────────── onboarding e estado pendente ─────────────

  it("e-mail confirmado + nome da OAB confirmado no cadastro: conta ATIVA com o perfil completo do espaço individual (D-040)", async () => {
    const email = "titular.um@example.test";
    const { res, s } = await signIn(email);
    expect(res.body.onboardingEstado).toBe("ACTIVE");
    const ses = await get("/v1/auth/sessao", s);
    expect(ses.body).toMatchObject({ onboardingEstado: "ACTIVE", nivelDeIdentidade: "VERIFICADA", perfil: "solo_lawyer" });
    expect(ses.body.capacidades).toEqual(expect.arrayContaining(["deadline:confirm", "representation:manage", "client:read", "deadline:create"]));
    expect(ses.body.capacidades).not.toContain("admin:manage");
    expect((await get("/v1/me", s)).status).toBe(200);
    const onb = await get("/v1/auth/onboarding", s);
    expect(onb.body).toMatchObject({ estado: "ACTIVE", nivelDeIdentidade: "VERIFICADA", restricoes: [], oab: { status: "PENDING_IDENTITY_VERIFICATION", nome: OAB_NAME, origemNome: "DJEN_REFERENCE" } });
    expect(onb.body.oab.declaracao.comprovaTitularidade).toBe(false); // a declaração continua registrada como declaração
    expect(JSON.stringify(onb.body)).not.toContain(OAB);
    expect((await get("/v1/directory/users", s)).status).toBe(403); // sem admin:manage

    // o laboratório (rotas sem capability própria) aceita a conta ativa
    const labCfg = app.get("LAB_CONFIG") as { enabled: boolean };
    const labWas = labCfg.enabled;
    labCfg.enabled = true;
    try {
      expect((await get("/v1/lab/sessao", s)).status).toBe(200);
      expect((await get("/v1/lab/missoes", s)).body.code).not.toBe("IDENTITY_NOT_VERIFIED");
    } finally {
      labCfg.enabled = labWas;
    }

    // confirmar prazo passa da autorização (o prazo inexistente é que falha)
    const rtD = app.get("DEADLINES_RUNTIME") as { apiEnabled: boolean; reviewActionsEnabled: boolean; linksEnabled: boolean };
    const saved = { ...rtD };
    Object.assign(rtD, { apiEnabled: true, reviewActionsEnabled: true, linksEnabled: true });
    try {
      expect((await get("/v1/prazos", s)).status).toBe(200);
      expect((await post(`/v1/prazos/${randomUUID()}/confirmar`, s, {})).body.code).not.toBe("ACCESS_DENIED");
    } finally {
      Object.assign(rtD, saved);
    }
    expect((await owner.query(`SELECT count(*)::int AS n FROM monitored_advocates`)).rows[0].n).toBe(0); // o advogado monitorado só vem com a descoberta
    // a ativação e a declaração ficaram na trilha (a declaração nunca vira prova)
    const claim = await claimOf(email);
    const ev = (await owner.query(`SELECT action FROM oab_verification_events WHERE claim_id=$1 ORDER BY created_at`, [claim.id])).rows.map((r) => r.action);
    expect(ev).toEqual(["DECLARATION_RECORDED", "NAME_CONFIRMED_ACTIVATED"]);
    const audit = (await owner.query(`SELECT origin, metadata FROM audit_events WHERE tenant_id=$1 AND action='oab.name_confirmed_activated'`, [claim.tenant_id])).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ origin: "self_signup", metadata: { provesOwnership: false, level: "NOME_CONFIRMADO" } });
  });

  it("descoberta para a conta nova: automática e idempotente, sob as flags do módulo; conta sem e-mail confirmado não passa", async () => {
    const { s } = await signIn("titular.um@example.test");
    const automation = app.get(DeadlinesAutomationService);
    const start = vi.spyOn(automation, "start").mockResolvedValue({ id: "run", status: "RUNNING" } as never);
    const list = vi.spyOn(automation, "list").mockResolvedValueOnce({ itens: [] }).mockResolvedValue({ itens: [{ id: "run" } as never] });
    const rt = app.get("AUTOMATION_RUNTIME") as { enabled: boolean; prerequisitesMet: boolean };
    const off = await post("/v1/auth/onboarding/descoberta", s, { automatico: true });
    expect(off.status).toBe(403);
    expect(off.body.code).toBe("AUTOMATION_DISABLED");
    Object.assign(rt, { enabled: true, prerequisitesMet: true });
    try {
      expect((await http().post("/v1/auth/onboarding/descoberta").set("Cookie", s.cookie).send({ automatico: true })).body.code).toBe("CSRF");
      const first = await post("/v1/auth/onboarding/descoberta", s, { automatico: true });
      expect(first.status).toBe(202);
      expect(first.body.iniciada).toBe(true);
      expect(start).toHaveBeenCalledTimes(1);
      expect(start.mock.calls[0]![1]).toEqual({ uf: "DF", numeroOab: OAB });
      const again = await post("/v1/auth/onboarding/descoberta", s, { automatico: true });
      expect(again.status).toBe(200);
      expect(again.body.iniciada).toBe(false);
      expect(start).toHaveBeenCalledTimes(1); // idempotente: não reinicia a cada visita
      // execução INTERROMPIDA (reinício da API) nunca termina sozinha: a visita seguinte retoma a busca
      list.mockResolvedValueOnce({ itens: [{ id: "run", status: "INTERRUPTED" } as never] });
      const resumed = await post("/v1/auth/onboarding/descoberta", s, { automatico: true });
      expect(resumed.status).toBe(202);
      expect(resumed.body.iniciada).toBe(true);
      expect(start).toHaveBeenCalledTimes(2);
      expect([401, 403]).toContain((await post("/v1/auth/onboarding/descoberta", (await signIn("sem.fonte.2@example.test")).s, { automatico: true })).status);
      expect(start).toHaveBeenCalledTimes(2);
    } finally {
      Object.assign(rt, { enabled: false, prerequisitesMet: false });
      list.mockRestore();
      start.mockRestore();
    }
  });

  it("operações de onboarding exigem CSRF e rejeitam tenantId do cliente", async () => {
    const { s } = await signIn("titular.um@example.test");
    const noCsrf = await http().post("/v1/auth/onboarding/reenviar-confirmacao").set("Cookie", s.cookie).send({});
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe("CSRF");
    expect((await http().get(`/v1/auth/onboarding?tenantId=${ids.tenantA}`).set("Cookie", s.cookie)).body.code).toBe("TENANT_CLAIM_REJECTED");
    expect((await http().get("/v1/auth/onboarding").set("Cookie", s.cookie).set("x-tenant-id", ids.tenantB)).status).toBe(403);
  });

  // ───────────── login, sessão, logout ─────────────

  it("erro de login idêntico para conta inexistente e senha errada; bloqueio progressivo após 5 falhas", async () => {
    const wrong = await signIn("titular.dois@example.test", "Senha-Errada-123");
    const unknown = await signIn("nao.existe@example.test", "Senha-Errada-123");
    expect(wrong.res.status).toBe(401);
    expect(unknown.res.status).toBe(401);
    expect({ ...wrong.res.body, correlationId: 0 }).toEqual({ ...unknown.res.body, correlationId: 0 });
    await signUp("bloqueio@example.test");
    for (let i = 0; i < 5; i += 1) await signIn("bloqueio@example.test", "Senha-Errada-123");
    const locked = await signIn("bloqueio@example.test", SYNTHETIC_PASSWORD);
    expect(locked.res.status).toBe(401);
    expect(locked.res.body.code).toBe("INVALID_CREDENTIALS");
    expect((await owner.query(`SELECT locked_until FROM identities WHERE email_normalized='bloqueio@example.test'`)).rows[0].locked_until).not.toBeNull();
    await owner.query(`UPDATE identities SET locked_until = NULL, failed_attempts = 0 WHERE email_normalized='bloqueio@example.test'`);
    expect((await signIn("bloqueio@example.test", SYNTHETIC_PASSWORD)).res.status).toBe(200);
  });

  it("limita tentativas de login por e-mail (429 com Retry-After)", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 11; i += 1) codes.push((await signIn("forca.login@example.test", "Senha-Errada-123", nextIp())).res.status);
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    const last = await signIn("forca.login@example.test", "Senha-Errada-123", nextIp());
    expect(last.res.status).toBe(429);
    expect(last.res.headers["retry-after"]).toBeDefined();
  });

  it("logout invalida a sessão no servidor (o cookie antigo deixa de valer)", async () => {
    const { s } = await signIn("titular.um@example.test");
    expect((await get("/v1/auth/sessao", s)).status).toBe(200);
    // sem o token CSRF, outro site não consegue encerrar a sessão do usuário (double-submit, como nas demais mutações)
    const forced = await http().post("/v1/auth/sair").set("Cookie", s.cookie);
    expect([forced.status, forced.body.code]).toEqual([403, "CSRF"]);
    expect((await get("/v1/auth/sessao", s)).status).toBe(200);
    const out = await http().post("/v1/auth/sair").set("Cookie", s.cookie).set("x-csrf-token", s.csrf);
    expect(out.status).toBe(204);
    expect(String(out.headers["set-cookie"])).toMatch(/jid=;/);
    expect((await get("/v1/auth/sessao", s)).status).toBe(401);
    expect((await get("/v1/auth/onboarding", s)).status).toBe(401);
  });

  it("sessões: expirada, revogada, de identidade (sem tenant) e antigas sem jti", async () => {
    const userA = ids.userA;
    const mk = (extra: { exp?: string; jti?: string; scope?: string; sub?: string; tenant?: boolean } = {}) => {
      let j = new SignJWT({ ...(extra.tenant === false ? {} : { tenantId: ids.tenantA }), ...(extra.scope ? { scope: extra.scope } : {}) }).setProtectedHeader({ alg: "HS256" }).setSubject(extra.sub ?? userA).setIssuedAt();
      if (extra.jti) j = j.setJti(extra.jti);
      return j.setExpirationTime(extra.exp ?? "1h").sign(secret);
    };
    const legacy = { cookie: `jid=${await mk()}`, csrf: "" };
    expect((await get("/v1/me", legacy)).status).toBe(401); // #80: token sem jti não é revogável e deixou de ser aceito
    expect((await get("/v1/me", { cookie: `jid=${await mk({ exp: "-1m" })}`, csrf: "" })).status).toBe(401);
    expect((await get("/v1/me", { cookie: `jid=${await mk({ jti: randomUUID() })}`, csrf: "" })).status).toBe(401); // jti desconhecido
    // sessão de identidade (sem tenant) não serve a nenhum endpoint de dados
    const idSess = await mk({ scope: "identity", tenant: false, jti: "00000000-0000-4000-8000-000000000001" });
    expect((await get("/v1/me", { cookie: `jid=${idSess}`, csrf: "" })).status).toBe(401);
    // revogação no banco (conta antiga que entra pela porta nova: sessão com jti, revogável)
    await legacyUser("sessao.revogavel@example.test", "Senha-Revogavel-1");
    const { s } = await signIn("sessao.revogavel@example.test", "Senha-Revogavel-1");
    expect((await get("/v1/me", s)).status).toBe(200);
    await owner.query(`UPDATE auth_sessions SET revoked_at = now()`);
    expect((await get("/v1/me", s)).status).toBe(401);
    await owner.query(`UPDATE auth_sessions SET revoked_at = NULL, expires_at = now() - interval '1 second' WHERE true`);
    expect((await get("/v1/me", s)).status).toBe(401);
  });

  it("endpoints privados acessados diretamente, sem cookie, respondem 401 (nenhum depende de middleware)", async () => {
    for (const [method, path] of [["get", "/v1/me"], ["get", "/v1/prazos"], ["get", "/v1/lab/sessao"], ["get", "/v1/auth/sessao"], ["get", "/v1/auth/onboarding"], ["get", "/v1/admin/oab-verificacoes"], ["post", "/v1/auth/onboarding/descoberta"], ["get", "/v1/prazos/automacao/execucoes"]] as const) {
      const r = await http()[method](path);
      expect(r.status, path).toBe(401);
    }
  });

  // ───────────── identidade global e contas antigas ─────────────

  it("conta antiga entra só com e-mail e senha, sem escritório; é migrada para identidade sem perder acesso", async () => {
    const before = (await owner.query(`SELECT identity_id, password_hash FROM users WHERE id=$1`, [ids.userA])).rows[0];
    expect(before.identity_id).toBeNull();
    const { res, s } = await signIn(fixtures.tenantA.email);
    expect(res.body).toEqual({ escopo: "TENANT", onboardingEstado: "ACTIVE" });
    expect((await get("/v1/me", s)).body).toMatchObject({ userId: ids.userA, tenantId: ids.tenantA });
    expect((await get("/v1/auth/sessao", s)).body).toMatchObject({ escopo: "TENANT", escritorio: fixtures.tenantA.slug }); // a casca da web mostra o escritório
    const after = (await owner.query(`SELECT identity_id, password_hash FROM users WHERE id=$1`, [ids.userA])).rows[0];
    expect(after.identity_id).not.toBeNull();
    expect(after.password_hash).toBe("!");
    expect((await signIn(fixtures.tenantA.email)).res.status).toBe(200);
    // #80: a porta antiga (com escritório, sem limite de tentativas) foi encerrada; só existe /v1/auth/entrar
    await http().post("/v1/auth/login").send({ email: fixtures.tenantA.adminEmail, password: SYNTHETIC_PASSWORD, tenantSlug: fixtures.tenantA.slug }).expect(404);
    await http().post("/v1/auth/logout").set("Cookie", s.cookie).expect(404);
  });

  it("mesmo e-mail em vários escritórios: a escolha vem DEPOIS de autenticar, só entre os vínculos da própria identidade", async () => {
    // usuário do tenant B com o MESMO e-mail do usuário do tenant A (admin) e a mesma senha sintética
    const hashRow = (await owner.query(`SELECT password_hash FROM users WHERE id=$1`, [ids.userB])).rows[0].password_hash;
    await owner.query(`INSERT INTO users (tenant_id, email, password_hash, display_name) VALUES ($1,$2,$3,'Admin Beta')`, [ids.tenantB, fixtures.tenantA.adminEmail, hashRow]);
    const profB = (await owner.query(`SELECT id FROM access_profiles WHERE tenant_id=$1 AND code='lawyer'`, [ids.tenantB])).rows[0].id;
    const uB = (await owner.query(`SELECT id FROM users WHERE tenant_id=$1 AND email=$2`, [ids.tenantB, fixtures.tenantA.adminEmail])).rows[0].id;
    await owner.query(`INSERT INTO memberships (tenant_id, user_id, profile_id) VALUES ($1,$2,$3)`, [ids.tenantB, uB, profB]);

    const wrong = await signIn(fixtures.tenantA.adminEmail, "Senha-Errada-123");
    expect(wrong.res.status).toBe(401);
    expect(JSON.stringify(wrong.res.body)).not.toMatch(/escrit|alpha|beta/i);
    const { res, s } = await signIn(fixtures.tenantA.adminEmail);
    expect(res.body).toEqual({ escopo: "IDENTITY", proximoPasso: "ESCOLHER_ESCRITORIO" });
    expect((await get("/v1/me", s)).status).toBe(401); // sessão sem tenant não acessa dados
    expect((await get("/v1/prazos/calendario", s)).status).toBe(401);
    const ses = await get("/v1/auth/sessao", s);
    expect(ses.body.escritorios).toHaveLength(2);

    const foreign = (await owner.query(`SELECT id FROM memberships WHERE user_id=$1`, [ids.userB])).rows[0].id; // vínculo de OUTRA identidade
    const denied = await post("/v1/auth/escritorios/selecionar", s, { workspaceId: foreign });
    expect(denied.status).toBe(403);
    expect((await http().post("/v1/auth/escritorios/selecionar").set("Cookie", s.cookie).send({ workspaceId: foreign })).body.code).toBe("CSRF");
    expect((await post("/v1/auth/escritorios/selecionar", s, { workspaceId: ses.body.escritorios[0].id, tenantId: ids.tenantB })).body.code).toBe("TENANT_CLAIM_REJECTED"); // tenantId do cliente nunca é aceito

    const pick = ses.body.escritorios.find((e: { nome: string }) => e.nome === "Escritório Beta");
    const chosen = await post("/v1/auth/escritorios/selecionar", s, { workspaceId: pick.id });
    expect(chosen.status).toBe(200);
    const s2 = { cookie: cookieHeader(chosen.headers["set-cookie"]), csrf: csrfFrom(chosen.headers["set-cookie"]) };
    expect((await get("/v1/me", s2)).body).toMatchObject({ tenantId: ids.tenantB, userId: uB });
    expect((await get("/v1/auth/sessao", s)).status).toBe(401); // a sessão de escolha foi revogada
  });

  // ───────────── recuperação de senha ─────────────

  it("recuperação de senha: resposta igual, token de uso único e expiração, sessões antigas revogadas", async () => {
    const email = "titular.dois@example.test";
    const old = (await signIn(email)).s;
    expect((await get("/v1/auth/sessao", old)).status).toBe(200);
    const ip = nextIp();
    const known = await http().post("/v1/auth/recuperar-senha").set("x-forwarded-for", ip).send({ email });
    const unknown = await http().post("/v1/auth/recuperar-senha").set("x-forwarded-for", ip).send({ email: "fantasma@example.test" });
    expect(known.status).toBe(202);
    expect(known.body).toEqual(unknown.body);
    expect(mails("fantasma@example.test").length).toBe(0);
    const token = tokenFrom(lastLink(email, "PASSWORD_RESET"));
    expect((await http().post("/v1/auth/redefinir-senha").set("x-forwarded-for", ip).send({ token, password: "curta" })).status).toBe(400);
    const done = await http().post("/v1/auth/redefinir-senha").set("x-forwarded-for", ip).send({ token, password: NEW_PASSWORD });
    expect(done.status).toBe(200);
    expect((await http().post("/v1/auth/redefinir-senha").set("x-forwarded-for", ip).send({ token, password: NEW_PASSWORD })).body.code).toBe("TOKEN_USED");
    expect((await get("/v1/auth/sessao", old)).status).toBe(401);
    expect((await signIn(email, SYNTHETIC_PASSWORD)).res.status).toBe(401);
    expect((await signIn(email, NEW_PASSWORD)).res.status).toBe(200);
    expect((await owner.query(`SELECT email_verified_at FROM identities WHERE email_normalized=$1`, [email])).rows[0].email_verified_at).not.toBeNull(); // provou a caixa de e-mail

    await http().post("/v1/auth/recuperar-senha").set("x-forwarded-for", ip).send({ email });
    await owner.query(`UPDATE auth_tokens SET expires_at = now() - interval '1 second' WHERE consumed_at IS NULL`);
    expect((await http().post("/v1/auth/redefinir-senha").set("x-forwarded-for", ip).send({ token: tokenFrom(lastLink(email, "PASSWORD_RESET")), password: NEW_PASSWORD })).body.code).toBe("TOKEN_EXPIRED");
  });

  it("recuperação de conta antiga ainda sem identidade: vincula pelo e-mail provado e unifica a senha", async () => {
    const email = "lawyer.beta@example.test";
    expect((await owner.query(`SELECT identity_id FROM users WHERE id=$1`, [ids.userB])).rows[0].identity_id).toBeNull();
    const ip = nextIp();
    await http().post("/v1/auth/recuperar-senha").set("x-forwarded-for", ip).send({ email }).expect(202);
    await http().post("/v1/auth/redefinir-senha").set("x-forwarded-for", ip).send({ token: tokenFrom(lastLink(email, "PASSWORD_RESET")), password: NEW_PASSWORD }).expect(200);
    expect((await owner.query(`SELECT identity_id FROM users WHERE id=$1`, [ids.userB])).rows[0].identity_id).not.toBeNull();
    const { res, s } = await signIn(email, NEW_PASSWORD);
    expect(res.body.onboardingEstado).toBe("ACTIVE");
    expect((await get("/v1/me", s)).body.tenantId).toBe(ids.tenantB);
  });

  /** Conta ANTIGA (sem identidade) no escritório A, com senha própria do dono. */
  async function legacyUser(email: string, password: string): Promise<string> {
    const pw = await hash(password, 4);
    const user = (await owner.query(`INSERT INTO users (tenant_id, email, password_hash, display_name) VALUES ($1,$2,$3,'Conta Antiga') RETURNING id`, [ids.tenantA, email, pw])).rows[0].id;
    await owner.query(`INSERT INTO memberships (tenant_id, user_id, profile_id) VALUES ($1,$2,$3)`, [ids.tenantA, user, ids.profileA]);
    return user;
  }

  it("e-mail de conta ANTIGA não pode ser ocupado por cadastro de terceiro; o login do dono nunca é bloqueado por isso", async () => {
    const email = "antiga.alvo@example.test";
    const ownerPassword = "Senha-Do-Dono-Antigo-7";
    await legacyUser(email, ownerPassword);
    await signUp(email); // terceiro tenta cadastrar o e-mail com a própria senha
    expect((await owner.query(`SELECT count(*)::int AS n FROM identities WHERE email_normalized=$1`, [email])).rows[0].n).toBe(0);
    expect(mails(email, "SIGNUP_ATTEMPT_EXISTING").length).toBe(1); // mesmo caminho de "e-mail já cadastrado" (sem enumeração)
    // além do limite de 5 falhas: o dono continua entrando com a senha da conta antiga
    for (let i = 0; i < 7; i += 1) expect([i, (await signIn(email, ownerPassword)).res.status]).toEqual([i, 200]);
  });

  it("recuperar a senha derruba também as sessões emitidas pela porta antiga (sem identidade) dos usuários vinculados", async () => {
    const email = "antiga.invadida@example.test";
    await legacyUser(email, "Senha-Vazada-Antiga-3");
    const { res: intruder, s: sess } = await signIn(email, "Senha-Vazada-Antiga-3");
    expect(intruder.status).toBe(200);
    expect((await get("/v1/me", sess)).status).toBe(200);
    const ip = nextIp();
    await http().post("/v1/auth/recuperar-senha").set("x-forwarded-for", ip).send({ email }).expect(202);
    await http().post("/v1/auth/redefinir-senha").set("x-forwarded-for", ip).send({ token: tokenFrom(lastLink(email, "PASSWORD_RESET")), password: NEW_PASSWORD }).expect(200);
    expect((await get("/v1/me", sess)).status).toBe(401); // quem estava dentro é expulso
  });

  // ───────────── isolamento das tabelas globais ─────────────

  it("o papel da aplicação não lê nem altera as tabelas globais nem vincula identidade diretamente", async () => {
    for (const t of ["identities", "auth_sessions", "auth_tokens", "signup_drafts", "oab_claims", "oab_declarations", "platform_reviewers", "oab_verification_evidence", "oab_verification_events"]) {
      await expect(appPool.query(`SELECT 1 FROM ${t} LIMIT 1`), t).rejects.toThrow(/permission denied/);
    }
    const c = await appPool.connect();
    try {
      await c.query("BEGIN");
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [ids.tenantA]);
      await expect(c.query(`UPDATE users SET identity_id = gen_random_uuid() WHERE id=$1`, [ids.userA])).rejects.toThrow();
      await c.query("ROLLBACK");
    } finally {
      c.release();
    }
    await expect(owner.query(`UPDATE oab_verification_events SET action='X'`)).rejects.toThrow(/OAB_EVENTS_APPEND_ONLY/);
  });

  // ───────────── verificação independente da OAB ─────────────

  describe("verificação independente da titularidade", () => {
    const target = "titular.um@example.test";
    let r1: Sess;
    let r2: Sess;
    let claimId: string;

    it("só revisores acessam a interface administrativa; sem ser revisor: 403 (não redireciona ao login)", async () => {
      expect((await grantReviewer(db.ownerUrl, "nao.existe@example.test"))).toBe(false);
      expect((await get("/v1/admin/oab-verificacoes", (await signIn(target)).s)).status).toBe(403); // autodeclarada: não é revisor
      const alpha = (await signIn(fixtures.tenantA.email)).s;
      const denied = await get("/v1/admin/oab-verificacoes", alpha);
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe("ACCESS_DENIED");
      expect(await grantReviewer(db.ownerUrl, fixtures.tenantA.email)).toBe(true);
      r1 = (await signIn(fixtures.tenantA.email)).s;
      // segundo revisor: usuário do tenant B (já migrado na recuperação de senha)
      expect(await grantReviewer(db.ownerUrl, "lawyer.beta@example.test")).toBe(true);
      r2 = (await signIn("lawyer.beta@example.test", NEW_PASSWORD)).s;
      const list = await get("/v1/admin/oab-verificacoes", r1);
      expect(list.status).toBe(200);
      claimId = (await claimOf(target)).id;
      const item = list.body.itens.find((i: { id: string }) => i.id === claimId);
      expect(item).toMatchObject({ uf: "DF", oabFinal: "••543", emailConfirmado: true, origemNome: "DJEN_REFERENCE", nomeReferencia: OAB_NAME });
      expect(item.outrosPedidosParaAMesmaInscricao).toBeGreaterThanOrEqual(1); // duplicidade sinalizada: outras identidades declararam a mesma inscrição
      expect(typeof item.autodeclaradaDesde).toBe("string");
    });

    it("o revisor vê a inscrição para consultá-la no cadastro oficial, e a declaração não vale como prova", async () => {
      const d = await get(`/v1/admin/oab-verificacoes/${claimId}`, r1);
      expect(d.status).toBe(200);
      expect(d.body).toMatchObject({ numeroOab: OAB, status: "PENDING_IDENTITY_VERIFICATION", declaracao: { comprovaTitularidade: false }, emailConfirmado: true });
      expect(d.body.politica.ok).toBe(false);
      expect(d.body.politica.violations).toContain("EVIDENCIA_FORTE_AUSENTE");
    });

    it("não aprova sem evidência verificável, com a mesma pessoa registrando e aprovando, nem com nome divergente sem justificativa", async () => {
      const just = "Conferido no cadastro oficial em consulta documentada.";
      const none = await post(`/v1/admin/oab-verificacoes/${claimId}/decisao`, r1, { decisao: "APROVAR", justificativa: just });
      expect(none.status).toBe(422);
      expect(none.body).toMatchObject({ code: "POLICY_NOT_SATISFIED" });
      expect(none.body.violacoes).toContain("EVIDENCIA_FORTE_AUSENTE");
      expect((await post(`/v1/admin/oab-verificacoes/${claimId}/decisao`, r1, { decisao: "APROVAR", justificativa: "curta" })).status).toBe(400);
      expect((await post(`/v1/admin/oab-verificacoes/${claimId}/evidencias`, r1, { tipo: "ICP_BRASIL_SIGNATURE" })).status).toBe(400); // adaptador ainda indisponível

      const ev = (nome: string, situacao = "REGULAR") => ({ tipo: "REVIEWER_OFFICIAL_CONSULT", consultadoEm: new Date().toISOString(), nomeNoRegistro: nome, situacao, hashRegistro: "a".repeat(64) });
      expect((await http().post(`/v1/admin/oab-verificacoes/${claimId}/evidencias`).set("Cookie", r1.cookie).send(ev(OAB_NAME))).status).toBe(403); // CSRF
      expect((await post(`/v1/admin/oab-verificacoes/${claimId}/evidencias`, r1, ev(OAB_NAME))).status).toBe(201);
      const solo = await post(`/v1/admin/oab-verificacoes/${claimId}/decisao`, r1, { decisao: "APROVAR", justificativa: just });
      expect(solo.status).toBe(422);
      expect(solo.body.violacoes).toEqual(["REVISOR_UNICO"]);

      // nome divergente da referência exige justificativa escrita; situação irregular nunca aprova
      expect((await post(`/v1/admin/oab-verificacoes/${claimId}/evidencias`, r2, ev("OUTRO NOME COMPLETO", "IRREGULAR"))).status).toBe(201);
      const irreg = await post(`/v1/admin/oab-verificacoes/${claimId}/decisao`, r2, { decisao: "APROVAR", justificativa: just });
      expect(irreg.body.violacoes).toContain("SITUACAO_IRREGULAR");
      expect((await owner.query(`SELECT status FROM oab_claims WHERE id=$1`, [claimId])).rows[0].status).toBe("PENDING_IDENTITY_VERIFICATION");
    });

    it("aprova com evidência, nome conciliado e DOIS revisores distintos: verifica, promove o perfil e cadastra o advogado monitorado, com trilha de auditoria", async () => {
      // a evidência irregular foi só um teste de bloqueio: troca por consulta regular feita por r1; aprova r2
      await owner.query(`DELETE FROM oab_verification_evidence WHERE payload->>'situacao' = 'IRREGULAR'`);
      const ok = await post(`/v1/admin/oab-verificacoes/${claimId}/decisao`, r2, { decisao: "APROVAR", justificativa: "Consulta ao cadastro oficial conferida; nome e situação regular." });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body.status).toBe("VERIFIED");

      const claim = (await owner.query(`SELECT * FROM oab_claims WHERE id=$1`, [claimId])).rows[0];
      expect(claim.status).toBe("VERIFIED");
      const prof = (await owner.query(`SELECT p.code FROM memberships m JOIN access_profiles p ON p.id=m.profile_id WHERE m.user_id=$1`, [claim.user_id])).rows[0];
      expect(prof.code).toBe("solo_lawyer");
      const adv = (await owner.query(`SELECT uf, oab_hint, identity_hmac, status FROM monitored_advocates WHERE tenant_id=$1`, [claim.tenant_id])).rows;
      expect(adv).toHaveLength(1);
      expect(adv[0]).toMatchObject({ uf: "DF", oab_hint: "543", status: "ACTIVE" });
      expect(JSON.stringify(adv)).not.toContain(OAB);
      const events = (await owner.query(`SELECT action, actor_identity_id FROM oab_verification_events WHERE claim_id=$1 ORDER BY created_at`, [claimId])).rows.map((e) => e.action);
      expect(events).toEqual(["DECLARATION_RECORDED", "NAME_CONFIRMED_ACTIVATED", "EVIDENCE_RECORDED", "EVIDENCE_RECORDED", "APPROVED"]);
      const audit = (await owner.query(`SELECT action, origin FROM audit_events WHERE tenant_id=$1 AND action LIKE 'oab.%' ORDER BY created_at`, [claim.tenant_id])).rows;
      expect(audit).toEqual(expect.arrayContaining([{ action: "oab.verification_approved", origin: "human_review" }, { action: "oab.declaration_recorded", origin: "user_declaration" }]));

      // o titular continua ACTIVE com as capabilities do perfil (incl. representation:manage)
      const { res, s } = await signIn(target);
      expect(res.body.onboardingEstado).toBe("ACTIVE");
      const me = await get("/v1/me", s);
      expect(me.status).toBe(200);
      expect(me.body.capabilities).toContain("representation:manage");
      expect((await get("/v1/directory/users", s)).status).toBe(403); // sem admin:manage
      expect((await get("/v1/audit", s)).status).toBe(200); // lawyer tem audit:read, mas só do próprio espaço
      expect((await get("/v1/audit", s)).body.every((a: { action: string }) => typeof a.action === "string")).toBe(true);
      expect((await post(`/v1/admin/oab-verificacoes/${claimId}/decisao`, r2, { decisao: "REJEITAR", justificativa: "Tentativa posterior de decidir de novo." })).body.code).toBe("CLAIM_NOT_PENDING");

      // a verificação manual PREVALECE: as demais declarações da mesma inscrição foram revogadas, sem acesso e com trilha
      const other = await claimOf("titular.dois@example.test");
      expect(other.status).toBe("REVOKED");
      expect(other.oab_ciphertext).toBeNull();
      const otherProf = (await owner.query(`SELECT p.code FROM memberships m JOIN access_profiles p ON p.id=m.profile_id WHERE m.user_id=$1`, [other.user_id])).rows[0];
      expect(otherProf.code).toBe("onboarding_pending");
      const otherEvents = (await owner.query(`SELECT action FROM oab_verification_events WHERE claim_id=$1 ORDER BY created_at`, [other.id])).rows.map((e) => e.action);
      expect(otherEvents).toContain("SUPERSEDED_BY_VERIFIED");
      expect((await owner.query(`SELECT 1 FROM audit_events WHERE tenant_id=$1 AND action='oab.declaration_revoked' AND origin='human_review'`, [other.tenant_id])).rowCount).toBe(1);
      const revoked = await signIn("titular.dois@example.test", NEW_PASSWORD);
      expect(revoked.res.body.onboardingEstado).toBe("IDENTITY_REJECTED");
      expect((await get("/v1/me", revoked.s)).status).toBe(403);
    });

    it("integra a descoberta EXISTENTE só para o titular verificado, sob as flags e capabilities do módulo", async () => {
      const { s } = await signIn(target);
      const automation = app.get(DeadlinesAutomationService);
      const start = vi.spyOn(automation, "start").mockResolvedValue({ id: "run", status: "RUNNING" } as never);
      const rt = app.get("AUTOMATION_RUNTIME") as { enabled: boolean; prerequisitesMet: boolean };
      const off = await post("/v1/auth/onboarding/descoberta", s);
      expect(off.status).toBe(403);
      expect(off.body.code).toBe("AUTOMATION_DISABLED");
      Object.assign(rt, { enabled: true, prerequisitesMet: true });
      try {
        expect((await http().post("/v1/auth/onboarding/descoberta").set("Cookie", s.cookie).send({})).body.code).toBe("CSRF");
        const go = await post("/v1/auth/onboarding/descoberta", s);
        expect(go.status).toBe(202);
        expect(start).toHaveBeenCalledTimes(1);
        expect(start.mock.calls[0]![1]).toEqual({ uf: "DF", numeroOab: OAB });
        // outro usuário sem OAB verificada não aciona a descoberta
        const other = (await signIn(fixtures.tenantA.adminEmail)).s;
        const denied = await post("/v1/auth/onboarding/descoberta", other);
        expect([401, 403]).toContain(denied.status);
        expect(start).toHaveBeenCalledTimes(1);
      } finally {
        Object.assign(rt, { enabled: false, prerequisitesMet: false });
      }
    });

    it("a mesma inscrição não pode ser verificada para uma segunda identidade; rejeição anula a cifra e mantém a conta sem acesso", async () => {
      await signUp("impostor@example.test");
      await verify("impostor@example.test");
      const imp = await claimOf("impostor@example.test");
      // inscrição já VERIFICADA para outra identidade: a conta nova fica no perfil RESTRITO, não no completo (D-040)
      expect((await signIn("impostor@example.test")).res.body.onboardingEstado).toBe("ACTIVE_DECLARED");
      expect((await owner.query(`SELECT p.code FROM memberships m JOIN access_profiles p ON p.id=m.profile_id WHERE m.user_id=$1`, [imp.user_id])).rows[0].code).toBe("declared_lawyer");
      expect((await owner.query(`SELECT action FROM oab_verification_events WHERE claim_id=$1 ORDER BY created_at`, [imp.id])).rows.map((r) => r.action)).toEqual(["DECLARATION_RECORDED", "SELF_DECLARED_ACTIVATED"]);
      // a conta restrita chegou a iniciar a descoberta (advogado monitorado ativo no espaço dela)
      await owner.query(`INSERT INTO monitored_advocates (tenant_id, uf, identity_hmac, key_id, oab_hint, created_by) VALUES ($1,'DF',$2,'k1','543',$3)`, [imp.tenant_id, "d".repeat(64), imp.user_id]);
      const list = await get("/v1/admin/oab-verificacoes", r1);
      const item = list.body.itens.find((i: { id: string }) => i.id === imp.id);
      expect(item).toBeDefined();
      const detail = await get(`/v1/admin/oab-verificacoes/${imp.id}`, r1);
      expect(detail.body.outrosPedidosParaAMesmaInscricao).toBeGreaterThanOrEqual(1); // inclui a inscrição já verificada de outro titular
      const ev = { tipo: "REVIEWER_OFFICIAL_CONSULT", consultadoEm: new Date().toISOString(), nomeNoRegistro: OAB_NAME, situacao: "REGULAR", hashRegistro: "b".repeat(64) };
      await post(`/v1/admin/oab-verificacoes/${imp.id}/evidencias`, r1, ev).expect(201);
      const clash = await post(`/v1/admin/oab-verificacoes/${imp.id}/decisao`, r2, { decisao: "APROVAR", justificativa: "Tentativa de verificar a mesma inscrição duas vezes." });
      expect(clash.status).toBe(409);
      expect(clash.body.code).toBe("OAB_ALREADY_VERIFIED");
      const rej = await post(`/v1/admin/oab-verificacoes/${imp.id}/decisao`, r2, { decisao: "REJEITAR", justificativa: "Inscrição já verificada para outro titular." });
      expect(rej.body.status).toBe("REJECTED");
      expect((await owner.query(`SELECT oab_ciphertext, status FROM oab_claims WHERE id=$1`, [imp.id])).rows[0]).toEqual({ oab_ciphertext: null, status: "REJECTED" });
      const { res, s } = await signIn("impostor@example.test");
      expect(res.body.onboardingEstado).toBe("IDENTITY_REJECTED");
      expect((await get("/v1/me", s)).status).toBe(403);
      // rejeição rebaixa a conta e desativa o advogado monitorado que a descoberta tinha cadastrado
      expect((await owner.query(`SELECT status, deactivation_reason FROM monitored_advocates WHERE tenant_id=$1`, [imp.tenant_id])).rows).toEqual([{ status: "INACTIVE", deactivation_reason: "CADASTRO_INCORRETO" }]);
      expect((await owner.query(`SELECT p.code FROM memberships m JOIN access_profiles p ON p.id=m.profile_id WHERE m.user_id=$1`, [imp.user_id])).rows[0].code).toBe("onboarding_pending");
    });

    it("não aprova com e-mail não confirmado e exige justificativa quando o nome diverge da referência", async () => {
      await signUp("sem.email@example.test", { oab: "88888" });
      const c = await claimOf("sem.email@example.test");
      const ev = { tipo: "REVIEWER_OFFICIAL_CONSULT", consultadoEm: new Date().toISOString(), nomeNoRegistro: "NOME DIFERENTE DA REFERENCIA", situacao: "REGULAR", hashRegistro: "c".repeat(64) };
      await post(`/v1/admin/oab-verificacoes/${c.id}/evidencias`, r1, ev).expect(201);
      const a = await post(`/v1/admin/oab-verificacoes/${c.id}/decisao`, r2, { decisao: "APROVAR", justificativa: "Tentativa com e-mail ainda não confirmado." });
      expect(a.body.violacoes).toEqual(expect.arrayContaining(["EMAIL_NAO_CONFIRMADO", "NOME_DIVERGENTE_SEM_JUSTIFICATIVA"]));
      await verify("sem.email@example.test");
      const b = await post(`/v1/admin/oab-verificacoes/${c.id}/decisao`, r2, { decisao: "APROVAR", justificativa: "Nome divergente justificado.", divergenciaNome: "Nome de solteira no cadastro; documento anexado ao processo interno." });
      expect(b.status, JSON.stringify(b.body)).toBe(200);
    });
  });
});
/* SECRET_SCAN_ALLOW_SYNTHETIC_END */
