import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pg from "pg";
import { hash } from "bcryptjs";
import type { INestApplication } from "@nestjs/common";
import { PROFILE_CAPABILITIES } from "@juridico-ia/contracts";
import { defaultTjdftCalendar, TJDFT_2026_PACK, type PublicationInput } from "@juridico-ia/domain";
import type { Principal } from "@juridico-ia/security";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { PRAZOS_MIGRATION_SQL } from "../src/database/migrations/prazos-migration";
import { DeadlinesService, maskProcessNumber } from "../src/modules/deadlines/deadlines.service";
import { createTestApp } from "./create-app";
import { probePool } from "./support/pool-probe";
import { fixtures, ids, seedSyntheticTenants, SYNTHETIC_PASSWORD } from "./fixtures";

/**
 * Prazos: persistência, auditoria, RLS e API. 100% sintético; nenhuma fonte externa. As datas esperadas vêm de
 * Docs/domain/prazos-exemplos-conferidos.md (derivadas à mão), não do motor.
 */
pg.types.setTypeParser(1082, (v: string) => v); // DATE como texto AAAA-MM-DD (sem fuso)
const N = (i: number) => String(i).padStart(20, "0");
const TEXT_5D = "Manifeste-se o autor no prazo de 5 (cinco) dias sobre a contestação. SENTINELA_TEOR_NAO_PERSISTIR";
const TEXT_3D = "Manifeste-se o autor no prazo de 3 dias.";
const pub = (n: number, text: string | null, availabilityDate: string, over: Partial<PublicationInput> = {}): PublicationInput => ({
  publicationRef: `pub-${n}`, processNumber: N(n), availabilityDate, communicationType: "Intimação", text, confidentiality: "PUBLIC", recipientPoles: ["A"], monitoredAdvocateMatched: true, declaredPole: "ATIVO", ...over,
});
const cookieHeader = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc : [sc ?? ""]).map((c) => c.split(";")[0] ?? "").join("; ");
const csrfFrom = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc.join(";") : (sc ?? "")).match(/jcsrf=([^;]+)/)?.[1] ?? "";

describe("módulo de prazos (API, persistência e isolamento)", () => {
  let db: ScratchDb;
  let app: INestApplication;
  let owner: pg.Client;
  let appPool: pg.Pool;
  let workerPool: pg.Pool;
  let pool: pg.Pool;
  const session: Record<string, { cookie: string; csrf: string }> = {};
  const http = () => request(app.getHttpServer());
  const post = (path: string, who: string, body: unknown = {}, headers: Record<string, string> = {}) => {
    const r = http().post(path).set("Cookie", session[who]!.cookie).set("x-csrf-token", session[who]!.csrf);
    for (const [k, v] of Object.entries(headers)) r.set(k, v);
    return r.send(body as object);
  };
  const get = (path: string, who: string) => http().get(path).set("Cookie", session[who]!.cookie);
  const systemA = { kind: "system" as const, tenantId: ids.tenantA };
  const systemB = { kind: "system" as const, tenantId: ids.tenantB };
  const principalA: Principal = { userId: ids.userA, tenantId: ids.tenantA, profileId: ids.profileA, profileCode: "lawyer", capabilities: [...PROFILE_CAPABILITIES.lawyer] };
  let svc: DeadlinesService;

  async function login(who: string, email: string, _slug: string) {
    const res = await http().post("/v1/auth/entrar").send({ email, password: SYNTHETIC_PASSWORD }).expect(200);
    session[who] = { cookie: cookieHeader(res.headers["set-cookie"]), csrf: csrfFrom(res.headers["set-cookie"]) };
  }
  async function addUser(email: string, profileCode: "paralegal" | "readonly") {
    const pw = await hash(SYNTHETIC_PASSWORD, 4);
    const prof = (await owner.query(`INSERT INTO access_profiles (tenant_id, code, name) VALUES ($1,$2,$2) RETURNING id`, [ids.tenantA, profileCode])).rows[0].id;
    for (const cap of PROFILE_CAPABILITIES[profileCode]) await owner.query(`INSERT INTO profile_capabilities (profile_id, capability) VALUES ($1,$2)`, [prof, cap]);
    const user = (await owner.query(`INSERT INTO users (tenant_id, email, password_hash, display_name) VALUES ($1,$2,$3,$2) RETURNING id`, [ids.tenantA, email, pw])).rows[0].id;
    await owner.query(`INSERT INTO memberships (tenant_id, user_id, profile_id) VALUES ($1,$2,$3)`, [ids.tenantA, user, prof]);
  }
  const rowOf = async (id: string) => (await owner.query(`SELECT * FROM process_deadlines WHERE id=$1`, [id])).rows[0];
  const idByPub = async (n: number) => (await owner.query(`SELECT id FROM process_deadlines WHERE publication_ref=$1`, [`pub-${n}`])).rows[0]?.id as string;

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    await seedSyntheticTenants(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    appPool = new pg.Pool({ connectionString: db.appUrl, max: 2 });
    workerPool = new pg.Pool({ connectionString: db.workerUrl, max: 1 });
    await addUser("paralegal.alpha@example.test", "paralegal");
    await addUser("readonly.alpha@example.test", "readonly");
    Object.assign(process.env, {
      NODE_ENV: "test",
      DATABASE_URL: db.ownerUrl,
      DATABASE_APP_URL: db.appUrl,
      WORKER_DATABASE_URL: db.workerUrl,
      /* SECRET_SCAN_ALLOW_SYNTHETIC_BEGIN */
      SESSION_SECRET: "test-session-secret-min-32-chars!!",
      /* SECRET_SCAN_ALLOW_SYNTHETIC_END */
      COOKIE_SECURE: "false",
      WEB_ORIGIN: "http://127.0.0.1:3000",
      PRAZOS_ENABLED: "true",
      PRAZOS_REVIEW_ENABLED: "true",
    });
    app = await createTestApp();
    pool = app.get("PG_POOL");
    svc = app.get("DEADLINES_SERVICE");
    await login("lawyerA", fixtures.tenantA.email, fixtures.tenantA.slug);
    await login("paralegalA", "paralegal.alpha@example.test", fixtures.tenantA.slug);
    await login("readonlyA", "readonly.alpha@example.test", fixtures.tenantA.slug);
    await login("lawyerB", fixtures.tenantB.email, fixtures.tenantB.slug);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await Promise.allSettled([owner?.end(), appPool?.end(), workerPool?.end()]);
    await db?.stop();
  });

  describe("acesso e segurança", () => {
    it("exige sessão e CSRF nos POST", async () => {
      await http().get("/v1/prazos").expect(401);
      await http().post("/v1/prazos/simulacao").send({}).expect(401);
      const r = await http().post("/v1/prazos/simulacao").set("Cookie", session.lawyerA!.cookie).send({});
      expect([r.status, r.body.code]).toEqual([403, "CSRF"]);
    });

    it("perfil sem deadline:create é negado e auditado", async () => {
      const r = await get("/v1/prazos", "readonlyA");
      expect([r.status, r.body.code]).toEqual([403, "ACCESS_DENIED"]);
      expect((await owner.query(`SELECT 1 FROM audit_events WHERE action='authorization.denied' AND entity='process_deadline' AND entity_id='deadline:create'`)).rowCount).toBeGreaterThan(0);
    });

    it("apoio (deadline:create) simula e consulta, mas NÃO confirma, corrige, descarta nem registra manualmente", async () => {
      await post("/v1/prazos/simulacao", "paralegalA", { availabilityDate: "2026-02-02", quantity: 5 }).expect(200);
      await get("/v1/prazos", "paralegalA").expect(200);
      const fake = "11111111-1111-4111-8111-1111111111ff";
      for (const [path, body] of [[`/v1/prazos/${fake}/confirmar`, {}], [`/v1/prazos/${fake}/corrigir`, { vencimento: "2026-03-01", justificativa: "justificativa valida" }], [`/v1/prazos/${fake}/descartar`, { justificativa: "justificativa valida" }], ["/v1/prazos/manual", { numeroProcesso: N(1), vencimento: "2026-03-01", justificativa: "justificativa valida" }]] as const) {
        const r = await post(path, "paralegalA", body);
        expect([path, r.status, r.body.code]).toEqual([path, 403, "ACCESS_DENIED"]);
      }
    });

    it("tenant vindo do cliente nunca é autoridade: corpo, query e cabeçalho divergentes são rejeitados", async () => {
      const a = await post("/v1/prazos/simulacao", "lawyerA", { availabilityDate: "2026-02-02", quantity: 5, tenantId: ids.tenantB });
      expect([a.status, a.body.code]).toEqual([403, "TENANT_CLAIM_REJECTED"]);
      const b = await get(`/v1/prazos?tenantId=${ids.tenantB}`, "lawyerA");
      expect([b.status, b.body.code]).toEqual([403, "TENANT_CLAIM_REJECTED"]);
      const c = await get("/v1/prazos", "lawyerA").set("x-tenant-id", ids.tenantB);
      expect([c.status, c.body.code]).toEqual([403, "TENANT_CLAIM_REJECTED"]);
    });

    it("desligado por padrão: sem PRAZOS_ENABLED nada responde", async () => {
      const saved = process.env.PRAZOS_ENABLED;
      delete process.env.PRAZOS_ENABLED;
      const off = await createTestApp();
      try {
        const login = await request(off.getHttpServer()).post("/v1/auth/entrar").send({ email: fixtures.tenantA.email, password: SYNTHETIC_PASSWORD }).expect(200);
        const r = await request(off.getHttpServer()).get("/v1/prazos").set("Cookie", cookieHeader(login.headers["set-cookie"]));
        expect([r.status, r.body.code]).toEqual([403, "DEADLINES_DISABLED"]);
      } finally {
        process.env.PRAZOS_ENABLED = saved;
        await off.close();
      }
    });

    it("o worker não tem nenhum privilégio nas tabelas novas; revisões são append-only até para o dono", async () => {
      await expect(workerPool.query(`SELECT 1 FROM process_deadlines`)).rejects.toThrow(/permission denied/i);
      await expect(workerPool.query(`SELECT 1 FROM process_deadline_revisions`)).rejects.toThrow(/permission denied/i);
    });
  });

  describe("calendário e simulação", () => {
    it("consulta o calendário de 2026 com fontes, 2027 PROVISÓRIO e a lacuna de 2028", async () => {
      const r = await get("/v1/prazos/calendario?ano=2026", "lawyerA").expect(200);
      expect(r.body).toMatchObject({ ano: 2026, coberto: true, tribunal: "TJDFT" });
      expect(r.body.eventos.length).toBe(TJDFT_2026_PACK.events.length);
      expect(r.body.eventos[0]).toHaveProperty("sourceUrl");
      expect((await get("/v1/prazos/calendario?ano=2027", "lawyerA").expect(200)).body).toMatchObject({ coberto: true, provisorio: true });
      expect((await get("/v1/prazos/calendario?ano=2028", "lawyerA").expect(200)).body).toMatchObject({ coberto: false, eventos: [] });
      await get("/v1/prazos/calendario?ano=abc", "lawyerA").expect(400);
    });

    it("simula sem persistir; o resultado nunca é definitivo; teor é rejeitado (schema estrito)", async () => {
      const r = await post("/v1/prazos/simulacao", "lawyerA", { availabilityDate: "2026-02-02", quantity: 5 }).expect(200);
      expect(r.body.resultado).toMatchObject({ validationStatus: "SUGGESTED", suggestedDueDate: "2026-02-10", isFinal: false });
      const prov = await post("/v1/prazos/simulacao", "lawyerA", { availabilityDate: "2026-12-14", quantity: 5 }).expect(200);
      expect(prov.body.resultado.validationStatus).toBe("REQUIRES_REVIEW"); // cai em 2027 (provisório): data só para conferência
      expect(prov.body.resultado.reasons).toContain("CALENDARIO_PROVISORIO:2027");
      const gap = await post("/v1/prazos/simulacao", "lawyerA", { availabilityDate: "2027-12-14", quantity: 5 }).expect(200);
      expect(gap.body.resultado).toMatchObject({ validationStatus: "CALENDAR_GAP", suggestedDueDate: null });
      const pessoal = await post("/v1/prazos/simulacao", "lawyerA", { availabilityDate: "2026-02-02", quantity: 5, channel: "INTIMACAO_PESSOAL" }).expect(200);
      expect(pessoal.body.resultado.validationStatus).toBe("UNSUPPORTED_RULE");
      expect((await post("/v1/prazos/simulacao", "lawyerA", { availabilityDate: "2026-02-02", quantity: 5, texto: "teor" })).status).toBe(400);
      expect((await post("/v1/prazos/simulacao", "lawyerA", { availabilityDate: "2026-02-30", quantity: 5 })).status).toBe(400);
      expect((await owner.query(`SELECT 1 FROM process_deadlines`)).rowCount).toBe(0);
    });
  });

  describe("candidatos, idempotência e minimização", () => {
    it("candidato com duração explícita vira sugestão; sem prazo não é persistido; ambíguo exige revisão", async () => {
      const a = await svc.ingest(systemA, pub(1, TEXT_5D, "2026-02-02"));
      expect(a).toMatchObject({ persisted: true, created: true, action: "CREATED" });
      expect(await svc.ingest(systemA, pub(2, "Anote-se a juntada do substabelecimento.", "2026-02-02"))).toMatchObject({ persisted: false });
      expect(await svc.ingest(systemA, pub(3, "Manifeste-se no prazo de 5 dias; depois, em 15 dias, junte documentos.", "2026-02-02"))).toMatchObject({ persisted: true });
      const r1 = await rowOf((await idByPub(1)));
      expect(r1).toMatchObject({ status: "SUGGESTED", candidate_status: "EXPLICIT_DURATION", calc_validation_status: "SUGGESTED", due_date: null, origin: "EXTRACTED" });
      expect(r1.suggested_due_date).toBe("2026-02-10");
      expect((await rowOf(await idByPub(3)))).toMatchObject({ status: "PENDING_REVIEW", candidate_status: "REQUIRES_REVIEW" });
    });

    it("#16 publicação duplicada não cria outro prazo nem outra revisão", async () => {
      const before = (await owner.query(`SELECT count(*)::int AS n FROM process_deadline_revisions`)).rows[0].n;
      const again = await svc.ingest(systemA, pub(1, TEXT_5D, "2026-02-02"));
      expect(again).toMatchObject({ persisted: true, created: false, action: "UNCHANGED" });
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_deadlines WHERE publication_ref='pub-1'`)).rows[0].n).toBe(1);
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_deadline_revisions`)).rows[0].n).toBe(before);
    });

    it("nenhuma coluna guarda o teor: só o hash; o sentinela do teor não aparece em nenhuma tabela nem na auditoria", async () => {
      const cols = (await owner.query(`SELECT column_name FROM information_schema.columns WHERE table_name IN ('process_deadlines','process_deadline_revisions')`)).rows.map((r) => r.column_name as string);
      expect(cols.filter((c) => /texto|teor|excerpt|trecho|content/i.test(c))).toEqual([]);
      const dump = JSON.stringify([(await owner.query(`SELECT * FROM process_deadlines`)).rows, (await owner.query(`SELECT * FROM process_deadline_revisions`)).rows, (await owner.query(`SELECT * FROM audit_events`)).rows]);
      expect(dump).not.toContain("SENTINELA_TEOR_NAO_PERSISTIR");
      expect(dump).not.toContain("contestação");
    });

    it("segredo de justiça (RF09): processo sigiloso rastreado não tem o teor analisado e o registro manual é negado", async () => {
      await owner.query(`INSERT INTO tracked_processes (tenant_id, process_number, sigilo_level) VALUES ($1,$2,1)`, [ids.tenantA, N(50)]);
      const r = await svc.ingest(systemA, pub(50, TEXT_5D, "2026-02-02", { confidentiality: undefined })); // sem sobrescrever: o sigilo vem de tracked_processes
      expect(r.persisted).toBe(true);
      expect(await rowOf(await idByPub(50))).toMatchObject({ status: "PENDING_REVIEW", candidate_status: "REQUIRES_REVIEW", rule_id: "SIGILO_TEOR_NAO_ANALISADO", suggested_due_date: null, text_sha256: null });
      const m = await post("/v1/prazos/manual", "lawyerA", { numeroProcesso: N(50), vencimento: "2026-03-10", justificativa: "justificativa valida" });
      expect([m.status, m.body.code]).toEqual([403, "SIGILO_RESTRICTED"]);
      expect((await owner.query(`SELECT 1 FROM audit_events WHERE action='deadline.manual.denied_sigilo'`)).rowCount).toBe(1);
    });
  });

  describe("revisão humana", () => {
    it("lista candidatos e detalha fundamentos; confirmação registra quem, quando, fundamento e versões", async () => {
      const list = await get("/v1/prazos/candidatos", "lawyerA").expect(200);
      const item = list.body.itens.find((i: { publicacaoRef: string }) => i.publicacaoRef === "pub-1");
      expect(item).toMatchObject({ status: "SUGGESTED", natureza: "SUGGESTION_NOT_REVIEWED", calculo: { vencimentoSugerido: "2026-02-10", definitivo: false }, decisao: null });
      const id = item.id as string;
      const detail = await get(`/v1/prazos/${id}`, "lawyerA").expect(200);
      expect(detail.body.prazo.calculoCompleto.legalBasis.length).toBeGreaterThan(2);
      expect(detail.body.revisoes).toHaveLength(1);

      const ok = await post(`/v1/prazos/${id}/confirmar`, "lawyerA", { fundamento: "Conferido com o calendário do TJDFT." }).expect(200);
      expect(ok.body.prazo).toMatchObject({ status: "CONFIRMED", natureza: "LAWYER_CONFIRMED_SYSTEM_CALCULATION", decisao: { vencimento: "2026-02-10", origemDoVencimento: "SYSTEM_CALCULATED", decididoPor: ids.userA } });
      const row = await rowOf(id);
      expect(row.decided_at).toBeInstanceOf(Date);
      expect(row.decision_basis).toContain("calendário");
      const revs = (await owner.query(`SELECT action, actor_kind, actor_user_id, calc_version, calendar_version FROM process_deadline_revisions WHERE deadline_id=$1 ORDER BY revision_no`, [id])).rows;
      expect(revs.map((r) => r.action)).toEqual(["SUGGESTED", "CONFIRMED"]);
      expect(revs[1]).toMatchObject({ actor_kind: "HUMAN", actor_user_id: ids.userA });
      expect(revs[1].calendar_version).toBe(defaultTjdftCalendar().version);
      const audit = (await owner.query(`SELECT metadata, entity_id FROM audit_events WHERE action='deadline.confirmed' AND entity_id=$1`, [id])).rows[0];
      expect(audit).toBeDefined();
      expect(JSON.stringify(audit.metadata)).not.toContain(N(1)); // número do processo nunca vai à auditoria
      const dup = await post(`/v1/prazos/${id}/confirmar`, "lawyerA", {});
      expect([dup.status, dup.body.code]).toEqual([409, "ALREADY_DECIDED"]);
    });

    it("cálculo com calendário não comprovado NÃO pode ser confirmado; o advogado registra o vencimento manualmente (HUMAN, justificado, auditado)", async () => {
      await svc.ingest(systemA, pub(10, TEXT_3D, "2026-04-16")); // 20/04 UNVERIFIED muda o resultado: 23/04 ou 24/04
      const id = await idByPub(10);
      expect(await rowOf(id)).toMatchObject({ status: "PENDING_REVIEW", calc_validation_status: "REQUIRES_REVIEW" });
      const blocked = await post(`/v1/prazos/${id}/confirmar`, "lawyerA", {});
      expect([blocked.status, blocked.body.code, blocked.body.motivo]).toEqual([409, "CALC_NOT_VALIDATED", "CALCULO_REQUIRES_REVIEW"]);

      expect((await post(`/v1/prazos/${id}/corrigir`, "lawyerA", { vencimento: "2026-04-23", justificativa: "curta" })).status).toBe(400);
      const fix = await post(`/v1/prazos/${id}/corrigir`, "lawyerA", { vencimento: "2026-04-23", justificativa: "Adotada a data mais cedo por prudência até esclarecer o ponto facultativo." }).expect(200);
      expect(fix.body.prazo).toMatchObject({ status: "CORRECTED", natureza: "LAWYER_MANUAL_ENTRY", decisao: { vencimento: "2026-04-23", origemDoVencimento: "HUMAN_MANUAL" }, calculo: { validacao: "REQUIRES_REVIEW" } });
      expect(fix.body.avisos.join(" ")).toContain("não é um cálculo validado pelo sistema");
      expect((await owner.query(`SELECT 1 FROM audit_events WHERE action='deadline.corrected' AND entity_id=$1`, [id])).rowCount).toBe(1);
    });

    it("#17 correção manual sobre prazo confirmado preserva a versão anterior na trilha", async () => {
      await svc.ingest(systemA, pub(11, TEXT_5D, "2026-02-02"));
      const id = await idByPub(11);
      await post(`/v1/prazos/${id}/confirmar`, "lawyerA", {}).expect(200);
      await post(`/v1/prazos/${id}/corrigir`, "lawyerA", { vencimento: "2026-02-09", justificativa: "Antecipado por decisão do escritório." }).expect(200);
      await post(`/v1/prazos/${id}/corrigir`, "lawyerA", { vencimento: "2026-02-11", justificativa: "Segunda correção, nova instrução do advogado." }).expect(200);
      const revs = (await owner.query(`SELECT action, due_date::text AS due, previous_due_date::text AS prev FROM process_deadline_revisions WHERE deadline_id=$1 ORDER BY revision_no`, [id])).rows;
      expect(revs.map((r) => [r.action, r.due, r.prev])).toEqual([["SUGGESTED", "2026-02-10", null], ["CONFIRMED", "2026-02-10", "2026-02-10"], ["CORRECTED", "2026-02-09", "2026-02-10"], ["CORRECTED", "2026-02-11", "2026-02-09"]]);
      expect((await rowOf(id)).due_date_source).toBe("HUMAN_MANUAL");
      const before = await post(`/v1/prazos/${id}/corrigir`, "lawyerA", { vencimento: "2026-02-01", justificativa: "Data anterior à disponibilização." });
      expect(before.status).toBe(422);
    });

    it("descartar exige justificativa e é final", async () => {
      await svc.ingest(systemA, pub(12, TEXT_5D, "2026-02-02"));
      const id = await idByPub(12);
      expect((await post(`/v1/prazos/${id}/descartar`, "lawyerA", {})).status).toBe(400);
      await post(`/v1/prazos/${id}/descartar`, "lawyerA", { justificativa: "Prazo dirigido à parte contrária." }).expect(200);
      expect(await rowOf(id)).toMatchObject({ status: "DISMISSED" });
      expect((await post(`/v1/prazos/${id}/confirmar`, "lawyerA", {})).status).toBe(409);
      expect((await post(`/v1/prazos/${id}/corrigir`, "lawyerA", { vencimento: "2026-03-01", justificativa: "Tentativa após descartar." })).status).toBe(409);
    });

    it("registro manual sem candidato: origem HUMAN, status CORRECTED, nunca validado pelo sistema; Idempotency-Key repete a mesma resposta", async () => {
      const body = { numeroProcesso: N(70), vencimento: "2026-05-20", justificativa: "Prazo extraído por leitura direta da decisão.", publicacaoRef: "pub-70" };
      const first = await post("/v1/prazos/manual", "lawyerA", body, { "idempotency-key": "k-manual-70" }).expect(201);
      const again = await post("/v1/prazos/manual", "lawyerA", body, { "idempotency-key": "k-manual-70" });
      expect([again.status, again.body.prazo.id]).toEqual([201, first.body.prazo.id]);
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_deadlines WHERE publication_ref='pub-70'`)).rows[0].n).toBe(1);
      expect(first.body.prazo).toMatchObject({ origem: "HUMAN_MANUAL", status: "CORRECTED", natureza: "LAWYER_MANUAL_ENTRY", calculo: { validacao: null, vencimentoSugerido: null } });
      const conflict = await post("/v1/prazos/manual", "lawyerA", { ...body, vencimento: "2026-05-21" }, { "idempotency-key": "k-manual-70" });
      expect([conflict.status, conflict.body.code]).toEqual([409, "IDEMPOTENCY_CONFLICT"]);
    });

    it("Idempotency-Key não segura duas conexões ao mesmo tempo (transação de idempotência não envolve a do serviço; sem exaustão do pool)", async () => {
      const probe = probePool(app.get<pg.Pool>("PG_POOL"));
      try {
        probe.reset();
        const body = { numeroProcesso: N(71), vencimento: "2026-05-20", justificativa: "Prazo extraído por leitura direta da decisão.", publicacaoRef: "pub-71" };
        await post("/v1/prazos/manual", "lawyerA", body, { "idempotency-key": "k-manual-71" }).expect(201);
        expect(probe.peak).toBe(1);
        expect(probe.active).toBe(0);
      } finally {
        probe.restore();
      }
    });
  });

  describe("proteção contra alteração silenciosa e calendário atualizado", () => {
    const calendar2 = () => {
      const base = defaultTjdftCalendar();
      return base.withYear({
        ...TJDFT_2026_PACK,
        sourceVersion: "tjdft-2026@portaria-extraordinaria-teste",
        events: [...TJDFT_2026_PACK.events, { id: "susp-extraordinaria-teste", dateStart: "2026-02-05", dateEnd: "2026-02-05", tribunal: "TJDFT", scope: "TRIBUNAL", kind: "SUSPENSAO_PRAZO", label: "teste", countingEffect: "SUSPENDS", expirationEffect: "NONE", legalBasis: "FIXTURE DE TESTE", sourceUrl: "https://exemplo.invalid/teste", verifiedAt: "2026-11-17" }],
      });
    };

    it("#18 confirmado não é sobrescrito por novo calendário: só recebe indicação de revisão, uma vez", async () => {
      await svc.ingest(systemA, pub(20, TEXT_5D, "2026-02-02"));
      const id = await idByPub(20);
      await post(`/v1/prazos/${id}/confirmar`, "lawyerA", {}).expect(200);
      expect((await rowOf(id)).due_date).toBe("2026-02-10");

      const svc2 = new DeadlinesService(pool, calendar2());
      const out = await svc2.reevaluateAll(systemA);
      expect(out.flagged).toBeGreaterThanOrEqual(1);
      const row = await rowOf(id);
      expect(row.status).toBe("CONFIRMED");
      expect(row.due_date).toBe("2026-02-10"); // vencimento adotado intacto
      expect(row).toMatchObject({ needs_review: true, needs_review_reason: "CALENDAR_UPDATED_RESULT_DIFFERS" });
      const revs = (await owner.query(`SELECT action, due_date::text AS due FROM process_deadline_revisions WHERE deadline_id=$1 ORDER BY revision_no`, [id])).rows;
      expect(revs.at(-1)).toEqual({ action: "FLAGGED_FOR_REVIEW", due: "2026-02-11" }); // novo resultado do sistema registrado, não aplicado
      const again = await svc2.reevaluateAll(systemA);
      expect(again.flagged).toBe(0); // não duplica a indicação
      const view = (await get(`/v1/prazos/${id}`, "lawyerA").expect(200)).body.prazo;
      expect(view.alerta.flags).toEqual(expect.arrayContaining(["CONFIRMADO", "REVISAO_NECESSARIA", "AFETADO_POR_NOVA_SUSPENSAO"]));
      expect((await post(`/v1/prazos/${id}/confirmar`, "lawyerA", {})).status).toBe(409);
    });

    it("#15 sugerido tem a sugestão substituída pelo calendário novo; confirmar com calendário defasado é bloqueado (CALCULATION_STALE)", async () => {
      await svc.ingest(systemA, pub(21, TEXT_5D, "2026-02-02"));
      const id = await idByPub(21);
      const svc2 = new DeadlinesService(pool, calendar2());
      await svc2.reevaluateAll(systemA);
      const row = await rowOf(id);
      expect(row.suggested_due_date).toBe("2026-02-11");
      expect(row.calendar_version).toBe(calendar2().version);
      const stale = await post(`/v1/prazos/${id}/confirmar`, "lawyerA", {}); // a API ainda usa o calendário original
      expect([stale.status, stale.body.code]).toEqual([409, "CALCULATION_STALE"]);
    });

    it("linha com cálculo e SEM data de disponibilização não derruba a reavaliação: é ignorada e as demais são recalculadas; confirmar é recusado (409)", async () => {
      await svc.ingest(systemA, pub(140, TEXT_5D, "2026-02-02"));
      await svc.ingest(systemA, pub(141, TEXT_5D, "2026-02-02"));
      const broken = await idByPub(140);
      const ok = await idByPub(141);
      // dado incompleto + calendário defasado: a confirmação precisa recalcular e não pode cair numa asserção `!`
      await owner.query(`UPDATE process_deadlines SET availability_date = NULL, calendar_version = 'calendario-anterior' WHERE id = $1`, [broken]);
      const svc2 = new DeadlinesService(pool, calendar2());
      const out = await svc2.reevaluateAll(systemA);
      expect(out).toMatchObject({ skipped: 1 });
      expect((await rowOf(ok)).calendar_version).toBe(calendar2().version);
      const c = await post(`/v1/prazos/${broken}/confirmar`, "lawyerA", {});
      expect([c.status, c.body.code]).toEqual([409, "CALC_NOT_VALIDATED"]);
    });

    it("sigilo NÃO verificado (caso D): nunca é promovido a SUGGESTED por recálculo nem confirmado pelo advogado, mesmo com destinatário confirmado e revisão habilitada", async () => {
      await svc.ingest(systemA, pub(130, TEXT_5D, "2026-02-02", { confidentiality: "UNKNOWN" }));
      const id = await idByPub(130);
      expect(await rowOf(id)).toMatchObject({ status: "PENDING_REVIEW", recipient_class: "CONFIRMED", suggested_due_date: "2026-02-10" });
      const svc2 = new DeadlinesService(pool, calendar2());
      await expect(svc2.reevaluateAll(systemA)).resolves.toBeDefined(); // antes tentava PENDING_REVIEW -> SUGGESTED e o banco recusava
      const after = await rowOf(id);
      expect(after.status).toBe("PENDING_REVIEW");
      expect(after.suggested_due_date).toBe("2026-02-11"); // o cálculo informativo acompanha o calendário, o status não muda
      const c = await post(`/v1/prazos/${id}/confirmar`, "lawyerA", {});
      expect([c.status, c.body.code]).toEqual([409, "SIGILO_NOT_VERIFIED"]);
      expect((await rowOf(id)).status).toBe("PENDING_REVIEW");
      expect((await rowOf(id)).due_date).toBeNull();
    });

    it("recipient CONFIRMED e prazo CONFIRMED são estados distintos: evidência de destinatário só habilita SUGGESTED, nunca confirma o vencimento", async () => {
      await svc.ingest(systemA, pub(131, TEXT_5D, "2026-02-02"));
      const r = await rowOf(await idByPub(131));
      expect(r).toMatchObject({ recipient_class: "CONFIRMED", status: "SUGGESTED", due_date: null, due_date_source: null, decided_by: null, decided_at: null, decision_basis: null });
      await expect(owner.query(`UPDATE process_deadlines SET recipient_class='PROBABLE' WHERE id=$1`, [r.id])).rejects.toThrow(/suggested_needs_recipient/);
      // só a decisão humana muda o estado do prazo
      const ok = await post(`/v1/prazos/${r.id}/confirmar`, "lawyerA", { fundamento: "Conferido pelo advogado com o calendário." });
      expect([ok.status, ok.body.prazo.status]).toEqual([200, "CONFIRMED"]);
      expect((await rowOf(r.id)).decided_by).not.toBeNull();
    });

    it("o banco impede UPDATE da decisão humana, transições inválidas, alteração de identidade, DELETE e edição de revisões", async () => {
      const id = await idByPub(20);
      const asApp = async (sql: string, params: unknown[] = []) => {
        const c = await appPool.connect();
        try {
          await c.query("BEGIN");
          await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [ids.tenantA]);
          await c.query(sql, params);
          await c.query("COMMIT");
        } catch (e) {
          await c.query("ROLLBACK");
          throw e;
        } finally {
          c.release();
        }
      };
      await expect(asApp(`UPDATE process_deadlines SET due_date='2026-12-01' WHERE id=$1`, [id])).rejects.toThrow(/silenciosamente/);
      await expect(asApp(`UPDATE process_deadlines SET decision_basis='troca silenciosa de fundamento' WHERE id=$1`, [id])).rejects.toThrow(/silenciosamente/);
      await expect(asApp(`UPDATE process_deadlines SET status='SUGGESTED' WHERE id=$1`, [id])).rejects.toThrow(/não permitida/);
      await expect(asApp(`UPDATE process_deadlines SET process_number='1' WHERE id=$1`, [id])).rejects.toThrow(/identidade/);
      await expect(asApp(`DELETE FROM process_deadlines WHERE id=$1`, [id])).rejects.toThrow(/permission denied/);
      await expect(asApp(`UPDATE process_deadline_revisions SET justification='x'`)).rejects.toThrow(/permission denied/);
      await expect(owner.query(`UPDATE process_deadline_revisions SET justification='x' WHERE deadline_id=$1`, [id])).rejects.toThrow(/append-only/);
      await expect(owner.query(`DELETE FROM process_deadline_revisions WHERE deadline_id=$1`, [id])).rejects.toThrow(/append-only/);
      const dismissed = await idByPub(12);
      await expect(owner.query(`UPDATE process_deadlines SET needs_review=true WHERE id=$1`, [dismissed])).rejects.toThrow(/final/);
    });

    it("CHECKs: confirmado exige decisão completa e cálculo validado; corrigido é sempre manual", async () => {
      const id = await idByPub(3);
      await expect(owner.query(`UPDATE process_deadlines SET status='CONFIRMED' WHERE id=$1`, [id])).rejects.toThrow(/check/i);
      await expect(owner.query(`UPDATE process_deadlines SET status='CORRECTED', due_date='2026-03-01', due_date_source='SYSTEM_CALCULATED', decided_by=$2, decided_at=now(), decision_basis='fundamento valido aqui' WHERE id=$1`, [id, ids.userA])).rejects.toThrow(/check/i);
    });
  });

  describe("isolamento entre escritórios", () => {
    it("#19 o escritório B não vê, não detalha, não confirma, não corrige nem descarta prazos do A", async () => {
      const id = await idByPub(1);
      expect((await get("/v1/prazos", "lawyerB").expect(200)).body.itens).toEqual([]);
      expect((await get(`/v1/prazos/${id}`, "lawyerB")).status).toBe(404);
      expect((await post(`/v1/prazos/${id}/confirmar`, "lawyerB", {})).status).toBe(404);
      expect((await post(`/v1/prazos/${id}/corrigir`, "lawyerB", { vencimento: "2026-03-01", justificativa: "justificativa valida" })).status).toBe(404);
      expect((await post(`/v1/prazos/${id}/descartar`, "lawyerB", { justificativa: "justificativa valida" })).status).toBe(404);
      expect((await get("/v1/prazos/alertas", "lawyerB").expect(200)).body.itens).toEqual([]);
      expect((await rowOf(id)).status).toBe("CONFIRMED"); // intocado
    });

    it("RLS: com o contexto do B o banco devolve zero linhas do A e recusa gravar para o A; sem contexto nada é visível", async () => {
      const q = async (tenant: string | null, sql: string, params: unknown[] = []) => {
        const c = await appPool.connect();
        try {
          await c.query("BEGIN");
          if (tenant) await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
          return await c.query(sql, params);
        } finally {
          await c.query("ROLLBACK").catch(() => undefined);
          c.release();
        }
      };
      expect((await q(ids.tenantB, `SELECT 1 FROM process_deadlines`)).rowCount).toBe(0);
      expect((await q(null, `SELECT 1 FROM process_deadlines`)).rowCount).toBe(0);
      expect((await q(ids.tenantA, `SELECT 1 FROM process_deadlines`)).rowCount).toBeGreaterThan(0);
      await expect(q(ids.tenantB, `INSERT INTO process_deadlines (tenant_id, publication_ref, process_number, rule_id, origin, status) VALUES ($1,'x','1','R','EXTRACTED','PENDING_REVIEW')`, [ids.tenantA])).rejects.toThrow(/row-level security/);
      expect((await q(ids.tenantB, `SELECT 1 FROM process_deadline_revisions`)).rowCount).toBe(0);
    });

    it("o mesmo número de processo/publicação em outro escritório é um prazo independente", async () => {
      expect(await svc.ingest(systemB, pub(1, TEXT_5D, "2026-02-02"))).toMatchObject({ created: true });
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_deadlines WHERE publication_ref='pub-1'`)).rows[0].n).toBe(2);
      expect((await get("/v1/prazos", "lawyerB").expect(200)).body.itens).toHaveLength(1);
    });
  });

  describe("alertas", () => {
    it("classificam vencidos, próximos, aguardando revisão e confirmados com data civil de Brasília", async () => {
      const at = (iso: string) => new DeadlinesService(pool, defaultTjdftCalendar(), () => new Date(iso));
      const p = principalA;
      const byRef = (r: Awaited<ReturnType<DeadlinesService["alerts"]>>, ref: string) => r.itens.find((i) => i.publicacaoRef === ref)!;
      // pub-1: confirmado para 10/02; pub-11: corrigido para 11/02; pub-3: aguardando revisão, sem data
      const d9 = await at("2026-02-09T15:00:00Z").alerts(p);
      expect(byRef(d9, "pub-1").alerta).toMatchObject({ level: "ATE_48H", daysUntilDue: 1 });
      expect(byRef(d9, "pub-11").alerta).toMatchObject({ level: "ATE_48H", daysUntilDue: 2 });
      expect(byRef(d9, "pub-3").alerta).toMatchObject({ level: "NORMAL", daysUntilDue: null, flags: ["AGUARDANDO_REVISAO"] });
      // fuso: 23h de 09/02 em Brasília ainda é véspera; 00h de 10/02 em Brasília é o dia do vencimento
      expect(byRef(await at("2026-02-10T02:00:00Z").alerts(p), "pub-1").alerta.level).toBe("ATE_48H");
      expect(byRef(await at("2026-02-10T03:00:00Z").alerts(p), "pub-1").alerta.level).toBe("VENCE_HOJE");
      expect(byRef(await at("2026-02-12T15:00:00Z").alerts(p), "pub-1").alerta).toMatchObject({ level: "VENCIDO", daysUntilDue: -2 });
      expect(byRef(d9, "pub-1").exigeRevisao).toBe(true); // marcado pelo calendário novo (testes anteriores)
      expect(byRef(d9, "pub-12")).toBeUndefined(); // descartado não gera alerta
    });
  });

  describe("interrupção e retomada", () => {
    it("#20 lote interrompido no meio e reprocessado converge sem duplicar prazos nem deixar revisões órfãs", async () => {
      const batch = Array.from({ length: 6 }, (_, i) => pub(100 + i, TEXT_5D, "2026-03-02"));
      // "queda" após 3 itens
      for (const p of batch.slice(0, 3)) await svc.ingest(systemA, p);
      await expect(svc.ingest(systemA, { ...batch[3]!, processNumber: "processo-invalido" })).rejects.toThrow();
      // retomada: reprocessa o lote inteiro
      const results = [];
      for (const p of batch) results.push(await svc.ingest(systemA, p));
      expect(results.filter((r) => r.created).length).toBe(3);
      expect(results.filter((r) => r.action === "UNCHANGED").length).toBe(3);
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_deadlines WHERE publication_ref LIKE 'pub-10_'`)).rows[0].n).toBe(6);
      const orphans = await owner.query(`SELECT d.id FROM process_deadlines d WHERE d.publication_ref LIKE 'pub-10_' AND NOT EXISTS (SELECT 1 FROM process_deadline_revisions r WHERE r.deadline_id=d.id)`);
      expect(orphans.rowCount).toBe(0);
    });

    it("ingestões concorrentes da mesma publicação resultam em um único prazo", async () => {
      const results = await Promise.all(Array.from({ length: 8 }, () => svc.ingest(systemA, pub(200, TEXT_5D, "2026-03-02"))));
      expect(results.filter((r) => r.created).length).toBe(1);
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_deadlines WHERE publication_ref='pub-200'`)).rows[0].n).toBe(1);
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_deadline_revisions r JOIN process_deadlines d ON d.id=r.deadline_id WHERE d.publication_ref='pub-200'`)).rows[0].n).toBe(1);
    });
  });

  describe("ações de revisão desabilitadas por padrão (sem autorização por processo)", () => {
    it("com PRAZOS_ENABLED mas sem PRAZOS_REVIEW_ENABLED, leitura e simulação funcionam e confirmar/corrigir/descartar/manual são negados sem tocar no banco", async () => {
      const saved = process.env.PRAZOS_REVIEW_ENABLED;
      delete process.env.PRAZOS_REVIEW_ENABLED;
      const off = await createTestApp();
      try {
        const lg = await request(off.getHttpServer()).post("/v1/auth/entrar").send({ email: fixtures.tenantA.email, password: SYNTHETIC_PASSWORD }).expect(200);
        const cookie = cookieHeader(lg.headers["set-cookie"]);
        const csrf = csrfFrom(lg.headers["set-cookie"]);
        const call = (m: "get" | "post", path: string, body?: object) => {
          const r = request(off.getHttpServer())[m](path).set("Cookie", cookie).set("x-csrf-token", csrf);
          return m === "post" ? r.send(body ?? {}) : r;
        };
        await call("get", "/v1/prazos").expect(200);
        await call("post", "/v1/prazos/simulacao", { availabilityDate: "2026-02-02", quantity: 5 }).expect(200);
        const id = await idByPub(1);
        const snapshot = JSON.stringify((await owner.query(`SELECT * FROM process_deadlines ORDER BY id`)).rows);
        const revs = (await owner.query(`SELECT count(*)::int AS n FROM process_deadline_revisions`)).rows[0].n;
        for (const [path, body] of [[`/v1/prazos/${id}/confirmar`, {}], [`/v1/prazos/${id}/corrigir`, { vencimento: "2026-03-01", justificativa: "justificativa valida" }], [`/v1/prazos/${id}/descartar`, { justificativa: "justificativa valida" }], ["/v1/prazos/manual", { numeroProcesso: N(1), vencimento: "2026-03-01", justificativa: "justificativa valida" }]] as const) {
          const r = await call("post", path, body);
          expect([path, r.status, r.body.code]).toEqual([path, 403, "REVIEW_ACTIONS_DISABLED"]);
        }
        expect(JSON.stringify((await owner.query(`SELECT * FROM process_deadlines ORDER BY id`)).rows)).toBe(snapshot);
        expect((await owner.query(`SELECT count(*)::int AS n FROM process_deadline_revisions`)).rows[0].n).toBe(revs);
      } finally {
        process.env.PRAZOS_REVIEW_ENABLED = saved;
        await off.close();
      }
    });
  });

  describe("justificativas livres dos advogados (LGPD)", () => {
    it("o texto livre fica só nas duas colunas comentadas; nunca vai para auditoria, outbox nem logs", async () => {
      const marker = "JUSTIFICATIVA_SENTINELA_LGPD_" + Date.now();
      await svc.ingest(systemA, pub(300, TEXT_5D, "2026-02-02"));
      const id = await idByPub(300);
      const out: string[] = [];
      const w = process.stdout.write.bind(process.stdout);
      const l = console.log;
      process.stdout.write = ((c: string | Uint8Array) => (out.push(String(c)), true)) as typeof process.stdout.write;
      console.log = (...a: unknown[]) => void out.push(a.map(String).join(" "));
      try {
        await post(`/v1/prazos/${id}/corrigir`, "lawyerA", { vencimento: "2026-02-12", justificativa: marker + " detalhe do caso" }).expect(200);
        await post(`/v1/prazos/${id}/descartar`, "lawyerA", { justificativa: marker + " descarte" }).expect(409); // corrigido não pode ser descartado
      } finally {
        process.stdout.write = w;
        console.log = l;
      }
      expect(out.join("\n")).not.toContain(marker);
      expect(JSON.stringify((await owner.query(`SELECT * FROM audit_events`)).rows)).not.toContain(marker);
      expect(JSON.stringify((await owner.query(`SELECT * FROM outbox_events`)).rows)).not.toContain(marker);
      const a = (await owner.query(`SELECT 1 FROM process_deadlines WHERE decision_basis LIKE $1`, [marker + "%"])).rowCount;
      const b = (await owner.query(`SELECT 1 FROM process_deadline_revisions WHERE justification LIKE $1`, [marker + "%"])).rowCount;
      expect([a, b]).toEqual([1, 1]);
      const comment = (await owner.query(`SELECT col_description('process_deadlines'::regclass, a.attnum) AS c FROM pg_attribute a WHERE a.attrelid='process_deadlines'::regclass AND a.attname='decision_basis'`)).rows[0].c as string;
      expect(comment).toContain("pendentes de decisao");
    });

    it("não há rotina de exclusão nem agendamento: nenhuma função de purge de prazos e nenhum DELETE concedido", async () => {
      const fns = (await owner.query(`SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app_private' AND (proname ILIKE '%deadline%' OR proname ILIKE '%prazo%')`)).rows.map((r) => r.proname as string).sort();
      expect(fns).toEqual(["deadline_expectations_guard", "deadline_revisions_append_only", "process_deadlines_guard"]);
      const del = await owner.query(`SELECT 1 FROM information_schema.role_table_grants WHERE table_name IN ('process_deadlines','process_deadline_revisions','monitored_advocates','process_representations','deadline_expectations') AND privilege_type='DELETE' AND grantee IN ('juridico_app','juridico_worker')`);
      expect(del.rowCount).toBe(0);
    });
  });

  describe("datas UNVERIFIED nunca geram vencimento confirmado automaticamente", () => {
    const UNVERIFIED_DAYS = ["2026-04-20", "2026-06-04", "2026-06-05", "2026-06-29", "2026-08-10", "2026-12-07", "2026-12-24", "2026-12-31"];

    it("ingestão em torno de cada data não comprovada: nada nasce confirmado, sem vencimento adotado, e o que diverge exige revisão", async () => {
      let i = 400;
      for (const day of UNVERIFIED_DAYS) {
        for (const delta of [-3, -1, 0]) {
          const d = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8)) + delta)).toISOString().slice(0, 10);
          await svc.ingest(systemA, pub(i++, TEXT_3D, d));
        }
      }
      const rows = (await owner.query(`SELECT status, due_date, decided_by, calc_validation_status, suggested_due_date, calc FROM process_deadlines WHERE publication_ref ~ '^pub-4[0-9][0-9]$'`)).rows;
      expect(rows.length).toBeGreaterThanOrEqual(20);
      for (const r of rows) {
        expect(["SUGGESTED", "PENDING_REVIEW"]).toContain(r.status);
        expect([r.due_date, r.decided_by]).toEqual([null, null]);
        if (r.calc_validation_status !== "SUGGESTED") expect(r.status).toBe("PENDING_REVIEW");
        if (r.calc && r.calc.alternatives.length > 0) expect(r.calc_validation_status).toBe("REQUIRES_REVIEW");
      }
      expect(rows.some((r) => r.calc_validation_status === "REQUIRES_REVIEW")).toBe(true);
    });

    it("cálculo que depende da dúvida não pode ser confirmado pela API; o registro manual auditado continua possível", async () => {
      const blocked = (await owner.query(`SELECT id FROM process_deadlines WHERE publication_ref ~ '^pub-4[0-9][0-9]$' AND calc_validation_status='REQUIRES_REVIEW'`)).rows;
      expect(blocked.length).toBeGreaterThan(0);
      for (const r of blocked) {
        const res = await post(`/v1/prazos/${r.id}/confirmar`, "lawyerA", {});
        expect([res.status, res.body.code]).toEqual([409, "CALC_NOT_VALIDATED"]);
      }
      const id = blocked[0].id as string;
      const fix = await post(`/v1/prazos/${id}/corrigir`, "lawyerA", { vencimento: "2026-12-30", justificativa: "Adotada data prudente até esclarecer o calendário." }).expect(200);
      expect(fix.body.prazo).toMatchObject({ natureza: "LAWYER_MANUAL_ENTRY", decisao: { origemDoVencimento: "HUMAN_MANUAL" } });
      expect(fix.body.avisos.join(" ")).toContain("não é um cálculo validado pelo sistema");
      expect((await owner.query(`SELECT 1 FROM audit_events WHERE action='deadline.corrected' AND entity_id=$1`, [id])).rowCount).toBe(1);
    });
  });

  describe("migration", () => {
    it("concede deadline:confirm só ao perfil lawyer, de forma idempotente e aditiva", async () => {
      const lawyers = (await owner.query(`SELECT p.tenant_id FROM access_profiles p JOIN profile_capabilities c ON c.profile_id=p.id WHERE p.code='lawyer' AND c.capability='deadline:confirm'`)).rowCount;
      expect(lawyers).toBe(2);
      const others = (await owner.query(`SELECT 1 FROM access_profiles p JOIN profile_capabilities c ON c.profile_id=p.id WHERE p.code<>'lawyer' AND c.capability='deadline:confirm'`)).rowCount;
      expect(others).toBe(0);
      // um perfil lawyer criado ANTES da migration (sem a capability) a recebe ao reaplicar o trecho de concessão
      const legacy = (await owner.query(`INSERT INTO tenants (slug, name) VALUES ('legado','Legado') RETURNING id`)).rows[0].id;
      const prof = (await owner.query(`INSERT INTO access_profiles (tenant_id, code, name) VALUES ($1,'lawyer','Advogado legado') RETURNING id`, [legacy])).rows[0].id;
      const start = PRAZOS_MIGRATION_SQL.indexOf("DO $$\nDECLARE\n  v_can_bypass");
      const grant = PRAZOS_MIGRATION_SQL.slice(start, PRAZOS_MIGRATION_SQL.indexOf("$$;", start + 10) + 3);
      await owner.query(grant);
      await owner.query(grant); // idempotente
      expect((await owner.query(`SELECT 1 FROM profile_capabilities WHERE profile_id=$1 AND capability='deadline:confirm'`, [prof])).rowCount).toBe(1);
      expect((await owner.query(`SELECT count(*)::int AS n FROM profile_capabilities WHERE profile_id=$1`, [prof])).rows[0].n).toBe(1); // só a nova capability; nada removido
    });
  });

  describe("calibração: sigilo não verificado e minimização do payload", () => {
    it("duração explícita com sigilo NÃO verificado fica PENDENTE de conferência; com sigilo público continua sugestão", async () => {
      const unknown = await svc.ingest(systemA, pub(90, TEXT_5D, "2026-02-02", { confidentiality: "UNKNOWN" }));
      expect(unknown).toMatchObject({ persisted: true, created: true });
      const row = await rowOf(await idByPub(90));
      expect(row).toMatchObject({ status: "PENDING_REVIEW", candidate_status: "EXPLICIT_DURATION", calc_validation_status: "SUGGESTED" });
      expect(row.review_reasons).toContain("SIGILO_NAO_VERIFICADO");
      expect(row.suggested_due_date).toBe("2026-02-10"); // o cálculo existe, mas ninguém o trata como sugestão limpa
      await svc.ingest(systemA, pub(91, TEXT_5D, "2026-02-02", { confidentiality: "PUBLIC" }));
      expect(await rowOf(await idByPub(91))).toMatchObject({ status: "SUGGESTED" });
    });

    it("nenhuma resposta de /v1/prazos devolve o número CNJ completo: só id opaco e máscara", async () => {
      const full = [N(90), N(91), N(1)];
      const list = await get("/v1/prazos", "lawyerA").expect(200);
      const alertas = await get("/v1/prazos/alertas", "lawyerA").expect(200);
      const cand = await get("/v1/prazos/candidatos", "lawyerA").expect(200);
      const id = await idByPub(90);
      const detail = await get(`/v1/prazos/${id}`, "lawyerA").expect(200);
      for (const res of [list, alertas, cand, detail]) {
        const text = JSON.stringify(res.body);
        for (const n of full) expect(text).not.toContain(n);
        expect(text).not.toMatch(/"numeroProcesso"/);
        expect(text).not.toMatch(/\d{20}/);
      }
      const item = list.body.itens.find((i: { publicacaoRef: string }) => i.publicacaoRef === "pub-90");
      expect(item.processo).toEqual({ mascara: "•••••••-••.0000.0.00.0090" });
      expect(maskProcessNumber("1234567")).toBe("•••4567");
    });

    it("filtrar por número continua possível (o cliente informa o número; a API não o devolve)", async () => {
      const r = await get(`/v1/prazos?processo=${N(90)}`, "lawyerA").expect(200);
      expect(r.body.itens).toHaveLength(1);
      expect(JSON.stringify(r.body)).not.toContain(N(90));
    });

    it("respostas de mutação (flag de revisão ligada só neste teste) também não devolvem o número completo", async () => {
      const m = await post("/v1/prazos/manual", "lawyerA", { numeroProcesso: N(92), vencimento: "2026-03-10", justificativa: "justificativa valida" });
      expect(m.status).toBe(201);
      expect(JSON.stringify(m.body)).not.toContain(N(92));
      expect(m.body.prazo.processo).toEqual({ mascara: "•••••••-••.0000.0.00.0092" });
    });
  });
});
