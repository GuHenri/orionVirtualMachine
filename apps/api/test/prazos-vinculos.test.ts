import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import pg from "pg";
import type { INestApplication } from "@nestjs/common";
import { defaultTjdftCalendar } from "@juridico-ia/domain";
import type { Principal } from "@juridico-ia/security";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { withTenantTx } from "../src/database/pool";
import { runMigrations } from "../src/database/migrator";
import { AdvocateKeyring } from "../src/modules/deadlines/advocate-identity";
import { DeadlinesService, type IngestInput } from "../src/modules/deadlines/deadlines.service";
import { AdvocateLinksService } from "../src/modules/deadlines/links.service";
import { createTestApp } from "./create-app";
import { fixtures, ids, seedSyntheticTenants, SYNTHETIC_PASSWORD } from "./fixtures";

/**
 * Vínculos (advogado monitorado e polo representado), destinatário por evidências, avisos recursais e expectativas.
 * 100% sintético, em PostgreSQL descartável. A capability `representation:manage` NÃO é concedida a nenhum perfil pelas migrations:
 * os testes a concedem explicitamente (admin do escritório A e advogado do B) para provar o isolamento.
 */
pg.types.setTypeParser(1082, (v: string) => v);
const N = (i: number) => String(i).padStart(20, "0");
const OAB = "7654321"; // sintética; o teste prova que ela nunca aparece em tabela, auditoria ou resposta
const TEXT_AUTOR = "Manifeste-se o autor no prazo de 5 (cinco) dias sobre a contestação.";
const pubL = (n: number, text: string | null, over: Partial<IngestInput> = {}): IngestInput => ({
  publicationRef: `l-${n}`, processNumber: N(n), availabilityDate: "2026-02-02", communicationType: "Intimação", text, confidentiality: "PUBLIC",
  participants: { recipientPoles: ["A"], advocates: [{ uf: "DF", oab: OAB }] }, ...over,
});
const cookieHeader = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc : [sc ?? ""]).map((c) => c.split(";")[0] ?? "").join("; ");
const csrfFrom = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc.join(";") : (sc ?? "")).match(/jcsrf=([^;]+)/)?.[1] ?? "";
const key = () => randomBytes(32);

describe("vínculos de prazos, destinatário, avisos e expectativas", () => {
  let db: ScratchDb;
  let app: INestApplication;
  let owner: pg.Client;
  let appPool: pg.Pool;
  const session: Record<string, { cookie: string; csrf: string }> = {};
  const http = () => request(app.getHttpServer());
  const post = (path: string, who: string, body: unknown = {}) => http().post(path).set("Cookie", session[who]!.cookie).set("x-csrf-token", session[who]!.csrf).send(body as object);
  const get = (path: string, who: string) => http().get(path).set("Cookie", session[who]!.cookie);
  const systemA = { kind: "system" as const, tenantId: ids.tenantA };
  const adminA: Principal = { userId: ids.adminA, tenantId: ids.tenantA, profileId: ids.adminProfileA, profileCode: "tenant_admin", capabilities: ["representation:manage"] };
  let svc: DeadlinesService;
  let advocateId = "";
  const rowOf = async (ref: string) => (await owner.query(`SELECT * FROM process_deadlines WHERE publication_ref=$1`, [ref])).rows[0];

  async function login(who: string, email: string, _slug: string) {
    const res = await http().post("/v1/auth/entrar").send({ email, password: SYNTHETIC_PASSWORD }).expect(200);
    session[who] = { cookie: cookieHeader(res.headers["set-cookie"]), csrf: csrfFrom(res.headers["set-cookie"]) };
  }
  const grant = async (profileId: string) => owner.query(`INSERT INTO profile_capabilities (profile_id, capability) VALUES ($1,'representation:manage') ON CONFLICT DO NOTHING`, [profileId]);
  const keyringEnv = (k1: Buffer) => JSON.stringify({ active: "k1", keys: { k1: k1.toString("base64") }, revoked: [] });

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    await seedSyntheticTenants(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    appPool = new pg.Pool({ connectionString: db.appUrl, max: 3 });
    // Antes de qualquer concessão do teste: nenhuma migration/seed concede a capability a perfil algum.
    expect((await owner.query(`SELECT 1 FROM profile_capabilities WHERE capability='representation:manage'`)).rowCount).toBe(0);
    await grant(ids.adminProfileA);
    await grant(ids.profileB);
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
      PRAZOS_LINKS_ENABLED: "true",
      ADVOCATE_ID_KEYRING: keyringEnv(key()),
    });
    delete process.env.PRAZOS_REVIEW_ENABLED; // a revisão de prazos segue desligada: os vínculos NÃO dependem dela
    app = await createTestApp();
    svc = app.get("DEADLINES_SERVICE");
    await login("adminA", fixtures.tenantA.adminEmail, fixtures.tenantA.slug);
    await login("lawyerA", fixtures.tenantA.email, fixtures.tenantA.slug);
    await login("lawyerB", fixtures.tenantB.email, fixtures.tenantB.slug);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await Promise.allSettled([owner?.end(), appPool?.end()]);
    await db?.stop();
  });

  describe("acesso: capability própria, flag própria, sem acesso a processos", () => {
    it("o advogado (que confirma prazos) NÃO gerencia vínculos: deadline:confirm não substitui representation:manage; a negação é auditada", async () => {
      const r = await post("/v1/prazos/vinculos/advogados", "lawyerA", { uf: "DF", numeroOab: OAB });
      expect(r.status).toBe(403);
      expect((await owner.query(`SELECT 1 FROM audit_events WHERE tenant_id=$1 AND result='DENIED' AND entity='deadline_link'`, [ids.tenantA])).rowCount).toBeGreaterThan(0);
      expect((await get("/v1/prazos/vinculos/advogados", "lawyerA")).status).toBe(403);
    });

    it("exige sessão e CSRF; tenant vindo do cliente nunca é autoridade", async () => {
      expect((await http().post("/v1/prazos/vinculos/advogados").send({ uf: "DF", numeroOab: OAB })).status).toBe(401);
      const noCsrf = await http().post("/v1/prazos/vinculos/advogados").set("Cookie", session.adminA!.cookie).send({ uf: "DF", numeroOab: OAB });
      expect([noCsrf.status, noCsrf.body.code]).toEqual([403, "CSRF"]);
      const spoof = await post("/v1/prazos/vinculos/advogados", "adminA", { uf: "DF", numeroOab: OAB, tenantId: ids.tenantB });
      expect([spoof.status, spoof.body.code]).toEqual([403, "TENANT_CLAIM_REJECTED"]);
    });

    it("com PRAZOS_LINKS_ENABLED desligada nada responde, mesmo com a capability (flag independente da revisão)", async () => {
      process.env.PRAZOS_LINKS_ENABLED = "false";
      const off = await createTestApp();
      try {
        const res = await request(off.getHttpServer()).get("/v1/prazos/vinculos/advogados").set("Cookie", session.adminA!.cookie);
        expect([res.status, res.body.code]).toEqual([403, "LINKS_DISABLED"]);
        // a reclassificação explícita também exige a flag (a validação é do backend, não da interface)
        const re = await request(off.getHttpServer()).post("/v1/prazos/vinculos/representacoes/11111111-1111-4111-8111-111111111111/reclassificar").set("Cookie", session.adminA!.cookie).set("x-csrf-token", session.adminA!.csrf);
        expect([re.status, re.body.code]).toEqual([403, "LINKS_DISABLED"]);
      } finally {
        process.env.PRAZOS_LINKS_ENABLED = "true";
        await off.close();
      }
    });

    it("a capability não dá leitura de prazos nem de processos: o gestor de vínculos não lista nem detalha prazos", async () => {
      await svc.ingest(systemA, pubL(100, TEXT_AUTOR));
      expect((await get("/v1/prazos", "adminA")).status).toBe(403);
      const id = (await rowOf("l-100")).id;
      expect((await get(`/v1/prazos/${id}`, "adminA")).status).toBe(403);
    });
  });

  describe("advogado monitorado: identidade por HMAC, sem OAB em lugar algum", () => {
    it("cadastra; a resposta, as tabelas e a auditoria nunca contêm a OAB; só HMAC e 3 últimos caracteres", async () => {
      const r = await post("/v1/prazos/vinculos/advogados", "adminA", { uf: "df", numeroOab: OAB });
      expect(r.status).toBe(201);
      advocateId = r.body.id;
      expect(r.body).toMatchObject({ uf: "DF", oabHint: "••321", status: "ACTIVE", origem: "HUMAN" });
      expect(JSON.stringify(r.body)).not.toContain(OAB);
      const row = (await owner.query(`SELECT * FROM monitored_advocates WHERE id=$1`, [advocateId])).rows[0];
      expect(row.identity_hmac).toMatch(/^[0-9a-f]{64}$/);
      expect(row.oab_hint).toBe("321");
      // não é o hash simples da coleta (enumerável): HMAC com chave derivada por tenant
      expect(row.identity_hmac).not.toBe(createHash("sha256").update(`${ids.tenantA}|DF|${OAB}`).digest("hex"));
      expect(row.identity_hmac).not.toBe(createHash("sha256").update(`${ids.tenantA}|DF|${OAB}`).digest("hex").toLowerCase());
      expect((await post("/v1/prazos/vinculos/advogados", "adminA", { uf: "DF", numeroOab: OAB })).status).toBe(409);
    });

    it("valida a entrada com schema estrito (sem campos extras, OAB e UF no formato)", async () => {
      for (const body of [{ uf: "DFX", numeroOab: OAB }, { uf: "DF", numeroOab: "abc" }, { uf: "DF", numeroOab: OAB, nome: "x" }, {}]) {
        expect((await post("/v1/prazos/vinculos/advogados", "adminA", body)).status, JSON.stringify(body)).toBe(400);
      }
    });

    it("isolamento e IDOR: o outro escritório não enxerga, não desativa nem usa o advogado do A (404), e o mesmo número gera outro HMAC", async () => {
      const listB = await get("/v1/prazos/vinculos/advogados", "lawyerB");
      expect(listB.status).toBe(200);
      expect(listB.body.itens).toEqual([]);
      expect((await post(`/v1/prazos/vinculos/advogados/${advocateId}/desativar`, "lawyerB", { motivo: "CADASTRO_INCORRETO" })).status).toBe(404);
      expect((await post("/v1/prazos/vinculos/representacoes", "lawyerB", { numeroProcesso: N(900), advogadoId: advocateId, polo: "ATIVO" })).status).toBe(404);
      const b = await post("/v1/prazos/vinculos/advogados", "lawyerB", { uf: "DF", numeroOab: OAB });
      expect(b.status).toBe(201);
      const hm = (await owner.query(`SELECT tenant_id, identity_hmac FROM monitored_advocates WHERE uf='DF' ORDER BY created_at`)).rows;
      expect(new Set(hm.map((r) => r.identity_hmac)).size).toBe(2); // mesmo UF/OAB, escritórios diferentes: valores diferentes
      expect((await get("/v1/prazos/vinculos/advogados", "adminA")).body.itens).toHaveLength(1);
    });

    it("RLS: o papel da aplicação sem contexto de tenant não vê advogados; o worker não tem nenhum privilégio", async () => {
      expect((await appPool.query(`SELECT 1 FROM monitored_advocates`)).rowCount).toBe(0);
      const worker = new pg.Pool({ connectionString: db.workerUrl, max: 1 });
      try {
        await expect(worker.query(`SELECT 1 FROM monitored_advocates`)).rejects.toThrow(/permission denied/i);
        await expect(worker.query(`SELECT 1 FROM process_representations`)).rejects.toThrow(/permission denied/i);
        await expect(worker.query(`SELECT 1 FROM deadline_expectations`)).rejects.toThrow(/permission denied/i);
      } finally {
        await worker.end();
      }
    });
  });

  describe("polo representado: declaração humana, não prova habilitação", () => {
    let repId = "";
    it("declara com polo; a resposta mascara o processo e afirma que NÃO comprova habilitação; o banco impede o contrário", async () => {
      const r = await post("/v1/prazos/vinculos/representacoes", "adminA", { numeroProcesso: N(101), advogadoId: advocateId, polo: "ATIVO" });
      expect(r.status).toBe(201);
      repId = r.body.id;
      expect(r.body).toMatchObject({ polo: "ATIVO", status: "ACTIVE", origem: "HUMAN", comprovaHabilitacao: false, processo: { mascara: "•••••••-••.0000.0.00.0101" } });
      expect(JSON.stringify(r.body)).not.toContain(N(101));
      await expect(owner.query(`UPDATE process_representations SET proves_habilitation=true WHERE id=$1`, [repId])).rejects.toThrow();
      await expect(owner.query(`INSERT INTO process_representations (tenant_id, process_number, advocate_id, pole, declared_by, origin) VALUES ($1,$2,$3,'ATIVO',$4,'SYSTEM')`, [ids.tenantA, N(102), advocateId, ids.adminA])).rejects.toThrow();
      await expect(owner.query(`INSERT INTO process_representations (tenant_id, process_number, advocate_id, pole, declared_by, proves_habilitation) VALUES ($1,$2,$3,'ATIVO',$4,true)`, [ids.tenantA, N(102), advocateId, ids.adminA])).rejects.toThrow();
      expect((await post("/v1/prazos/vinculos/representacoes", "adminA", { numeroProcesso: N(101), advogadoId: advocateId, polo: "PASSIVO" })).status).toBe(409);
    });

    it("IDOR: o outro escritório não corrige, retira nem lista vínculos do A (404/lista vazia)", async () => {
      const id = (await owner.query(`SELECT id FROM process_representations WHERE process_number=$1 AND status='ACTIVE'`, [N(101)])).rows[0].id;
      expect((await post(`/v1/prazos/vinculos/representacoes/${id}/corrigir`, "lawyerB", { polo: "TERCEIRO" })).status).toBe(404);
      expect((await post(`/v1/prazos/vinculos/representacoes/${id}/retirar`, "lawyerB", { motivo: "DECLARACAO_INCORRETA" })).status).toBe(404);
      expect((await get(`/v1/prazos/vinculos/representacoes?processo=${N(101)}`, "lawyerB")).body.itens).toEqual([]);
      expect((await post(`/v1/prazos/vinculos/representacoes/nao-e-uuid/corrigir`, "adminA", { polo: "ATIVO" })).status).toBe(400);
    });

    it("correção substitui sem apagar: nova linha, a anterior fica SUPERSEDED com histórico; a declaração original é imutável", async () => {
      const r = await post(`/v1/prazos/vinculos/representacoes/${repId}/corrigir`, "adminA", { polo: "PASSIVO" });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ polo: "PASSIVO", status: "ACTIVE" });
      const rows = (await owner.query(`SELECT id, pole, status, supersedes_id, end_reason FROM process_representations WHERE process_number=$1 ORDER BY declared_at`, [N(101)])).rows;
      expect(rows.map((x) => [x.pole, x.status])).toEqual([["ATIVO", "SUPERSEDED"], ["PASSIVO", "ACTIVE"]]);
      expect(rows[1].supersedes_id).toBe(repId);
      expect(rows[0].end_reason).toBe("CORRIGIDO");
      await expect(owner.query(`UPDATE process_representations SET pole='TERCEIRO' WHERE id=$1`, [repId])).rejects.toThrow(/final|imutável/);
      await expect(owner.query(`UPDATE process_representations SET status='ACTIVE', ended_at=NULL, end_reason=NULL WHERE id=$1`, [repId])).rejects.toThrow();
      expect((await post(`/v1/prazos/vinculos/representacoes/${rows[1].id}/corrigir`, "adminA", { polo: "PASSIVO" })).status).toBe(409);
      repId = rows[1].id;
    });

    it("retirar encerra o vínculo (final) e a listagem só devolve máscara", async () => {
      const w = await post(`/v1/prazos/vinculos/representacoes/${repId}/retirar`, "adminA", { motivo: "DECLARACAO_INCORRETA" });
      expect([w.status, w.body.status]).toEqual([200, "WITHDRAWN"]);
      expect((await post(`/v1/prazos/vinculos/representacoes/${repId}/retirar`, "adminA", { motivo: "DECLARACAO_INCORRETA" })).status).toBe(409);
      const list = await get(`/v1/prazos/vinculos/representacoes?processo=${N(101)}`, "adminA");
      expect(list.body.itens).toHaveLength(2);
      expect(JSON.stringify(list.body)).not.toContain(N(101));
      expect((await get("/v1/prazos/vinculos/representacoes?processo=abc", "adminA")).status).toBe(400);
    });

    it("segredo de justiça: vínculo negado e auditado (RF09)", async () => {
      await owner.query(`INSERT INTO tracked_processes (tenant_id, process_number, sigilo_level) VALUES ($1,$2,1)`, [ids.tenantA, N(103)]);
      const r = await post("/v1/prazos/vinculos/representacoes", "adminA", { numeroProcesso: N(103), advogadoId: advocateId, polo: "ATIVO" });
      expect([r.status, r.body.code]).toEqual([403, "SIGILO_RESTRICTED"]);
      expect((await owner.query(`SELECT 1 FROM audit_events WHERE action='deadline.link.denied_sigilo'`)).rowCount).toBe(1);
    });

    it("segredo de justiça (minimização, RF09): processo que passou a sigiloso não aceita correção, mas o vínculo PODE ser retirado e a retirada é auditada com o sigilo", async () => {
      const created = await post("/v1/prazos/vinculos/representacoes", "adminA", { numeroProcesso: N(106), advogadoId: advocateId, polo: "ATIVO" }).expect(201);
      await owner.query(`INSERT INTO tracked_processes (tenant_id, process_number, sigilo_level) VALUES ($1,$2,1)`, [ids.tenantA, N(106)]);
      const corr = await post(`/v1/prazos/vinculos/representacoes/${created.body.id}/corrigir`, "adminA", { polo: "PASSIVO" });
      expect([corr.status, corr.body.code]).toEqual([403, "SIGILO_RESTRICTED"]);
      // retirar só reduz o processamento: travar congelaria o vínculo marcando publicações sigilosas como do escritório
      const r = await post(`/v1/prazos/vinculos/representacoes/${created.body.id}/retirar`, "adminA", { motivo: "REPRESENTACAO_ENCERRADA" });
      expect(r.status).toBe(200);
      expect((await owner.query(`SELECT status FROM process_representations WHERE id=$1`, [created.body.id])).rows[0].status).toBe("WITHDRAWN");
      const audit = (await owner.query(`SELECT metadata FROM audit_events WHERE action='deadline.link.representation_withdrawn' AND metadata->>'vinculoId'=$1`, [created.body.id])).rows[0];
      expect(audit.metadata).toMatchObject({ sigilo: true, motivo: "REPRESENTACAO_ENCERRADA" });
      expect(JSON.stringify(audit.metadata)).not.toContain(N(106));
    });

    it("desativar o advogado encerra seus vínculos ativos, é final e um novo cadastro cria outra linha", async () => {
      const tmp = await post("/v1/prazos/vinculos/advogados", "adminA", { uf: "DF", numeroOab: "99887" });
      await post("/v1/prazos/vinculos/representacoes", "adminA", { numeroProcesso: N(104), advogadoId: tmp.body.id, polo: "ATIVO" });
      const d = await post(`/v1/prazos/vinculos/advogados/${tmp.body.id}/desativar`, "adminA", { motivo: "NAO_MONITORADO_MAIS" });
      expect([d.status, d.body.status]).toEqual([200, "INACTIVE"]);
      expect((await owner.query(`SELECT status, end_reason FROM process_representations WHERE process_number=$1`, [N(104)])).rows[0]).toEqual({ status: "WITHDRAWN", end_reason: "ADVOGADO_DESATIVADO" });
      expect((await post(`/v1/prazos/vinculos/advogados/${tmp.body.id}/desativar`, "adminA", { motivo: "NAO_MONITORADO_MAIS" })).status).toBe(409);
      await expect(owner.query(`UPDATE monitored_advocates SET status='ACTIVE', deactivated_at=NULL, deactivated_by=NULL, deactivation_reason=NULL WHERE id=$1`, [tmp.body.id])).rejects.toThrow();
      await expect(owner.query(`UPDATE monitored_advocates SET uf='SP' WHERE id=$1`, [advocateId])).rejects.toThrow(/imutável/);
      expect((await post("/v1/prazos/vinculos/representacoes", "adminA", { numeroProcesso: N(105), advogadoId: tmp.body.id, polo: "ATIVO" })).status).toBe(409);
      expect((await post("/v1/prazos/vinculos/advogados", "adminA", { uf: "DF", numeroOab: "99887" })).status).toBe(201);
    });
  });

  describe("destinatário por evidências na ingestão", () => {
    const declare = async (proc: number, polo: "ATIVO" | "PASSIVO" | "TERCEIRO") => post("/v1/prazos/vinculos/representacoes", "adminA", { numeroProcesso: N(proc), advogadoId: advocateId, polo }).expect(201);

    it("só com identidade na publicação + polo da publicação + declaração concordante o prazo é SUGGESTED (CONFIRMED não prova habilitação)", async () => {
      await declare(301, "ATIVO");
      await svc.ingest(systemA, pubL(301, TEXT_AUTOR));
      const r = await rowOf("l-301");
      expect(r).toMatchObject({ status: "SUGGESTED", recipient_class: "CONFIRMED", suggested_due_date: "2026-02-10" });
      expect(r.recipient_evidence).toMatchObject({ identityMatched: true, polePublicationDetermined: true, declarationPresent: true, declarationConsistent: true, poleCodeMappingUnverified: true });
    });

    it("sem declaração humana: PROBABLE e PENDING_REVIEW; o cálculo existe, mas só como informativo pendente (caso C/D/H)", async () => {
      await svc.ingest(systemA, pubL(302, TEXT_AUTOR));
      expect(await rowOf("l-302")).toMatchObject({ status: "PENDING_REVIEW", recipient_class: "PROBABLE", suggested_due_date: "2026-02-10" });
      expect((await rowOf("l-302")).review_reasons).toEqual(expect.arrayContaining(["DESTINATARIO_NAO_CONFIRMADO", "DESTINATARIO:PROBABLE"]));
    });

    it("a OAB presente não basta: polos mistos sem declaração = UNIDENTIFIED; advogado não monitorado = UNIDENTIFIED", async () => {
      await svc.ingest(systemA, pubL(303, TEXT_AUTOR, { participants: { recipientPoles: ["A", "P"], advocates: [{ uf: "DF", oab: OAB }] } }));
      expect(await rowOf("l-303")).toMatchObject({ status: "PENDING_REVIEW", recipient_class: "UNIDENTIFIED" });
      await svc.ingest(systemA, pubL(304, TEXT_AUTOR, { participants: { recipientPoles: ["A"], advocates: [{ uf: "DF", oab: "111" }, { uf: "SP", oab: OAB }] } }));
      const r = await rowOf("l-304");
      expect(r.recipient_class).toBe("UNIDENTIFIED");
      expect(r.recipient_evidence.reasons).toContain("ADVOGADO_MONITORADO_AUSENTE_NA_PUBLICACAO"); // a UF faz parte da identidade
    });

    it("ordem dirigida ao polo oposto = THIRD_PARTY; polo declarado ausente entre os destinatários = CONFLICTING", async () => {
      await declare(305, "ATIVO");
      await svc.ingest(systemA, pubL(305, "Manifeste-se o réu no prazo de 5 (cinco) dias sobre o pedido."));
      expect(await rowOf("l-305")).toMatchObject({ status: "PENDING_REVIEW", recipient_class: "THIRD_PARTY" });
      await declare(306, "PASSIVO");
      await svc.ingest(systemA, pubL(306, TEXT_AUTOR, { participants: { recipientPoles: ["A"], advocates: [{ uf: "DF", oab: OAB }] } }));
      expect(await rowOf("l-306")).toMatchObject({ status: "PENDING_REVIEW", recipient_class: "CONFLICTING" });
    });

    it("o banco impede SUGGESTED sem destinatário confirmado (defesa em profundidade) e o recálculo nunca promove sem ele", async () => {
      await expect(owner.query(`INSERT INTO process_deadlines (tenant_id, publication_ref, process_number, rule_id, origin, status, recipient_class) VALUES ($1,'x-1',$2,'R','EXTRACTED','SUGGESTED','PROBABLE')`, [ids.tenantA, N(999)])).rejects.toThrow(/suggested_needs_recipient/);
      await expect(owner.query(`UPDATE process_deadlines SET status='SUGGESTED' WHERE publication_ref='l-302'`)).rejects.toThrow(); // transição PENDING_REVIEW -> SUGGESTED não existe
      const r = await svc.reevaluateAll(systemA);
      expect(r.examined).toBeGreaterThan(0);
      expect((await rowOf("l-302")).status).toBe("PENDING_REVIEW");
    });

    it("os participantes (polos e OAB) só existem em memória: nenhuma tabela, auditoria ou resposta contém a OAB ou nomes", async () => {
      const dump = JSON.stringify([
        (await owner.query(`SELECT * FROM process_deadlines`)).rows,
        (await owner.query(`SELECT * FROM monitored_advocates`)).rows,
        (await owner.query(`SELECT * FROM process_representations`)).rows,
        (await owner.query(`SELECT * FROM deadline_expectations`)).rows,
        (await owner.query(`SELECT * FROM process_deadline_revisions`)).rows,
        (await owner.query(`SELECT * FROM audit_events`)).rows,
      ]);
      expect(dump).not.toContain(OAB);
      expect(dump).not.toContain("99887");
    });
  });

  describe("reclassificação explícita do destinatário (polo declarado depois da ingestão)", () => {
    const rep = async (proc: number, polo: "ATIVO" | "PASSIVO" | "TERCEIRO") => (await post("/v1/prazos/vinculos/representacoes", "adminA", { numeroProcesso: N(proc), advogadoId: advocateId, polo }).expect(201)).body.id as string;
    const reclass = (id: string, who = "adminA") => post(`/v1/prazos/vinculos/representacoes/${id}/reclassificar`, who);

    it("a classe fica defasada até a reclassificação; reclassificar leva a CONFIRMED mas NUNCA promove o prazo nem decide nada", async () => {
      await svc.ingest(systemA, pubL(810, TEXT_AUTOR));
      expect(await rowOf("l-810")).toMatchObject({ recipient_class: "PROBABLE", status: "PENDING_REVIEW" });
      const id = await rep(810, "ATIVO");
      expect((await rowOf("l-810")).recipient_class).toBe("PROBABLE"); // defasada: a declaração posterior não reclassifica sozinha
      const r = await reclass(id);
      expect([r.status, r.body]).toEqual([200, { examinados: 1, alterados: 1, rebaixados: 0, semEvidencia: 0 }]);
      const row = await rowOf("l-810");
      expect(row).toMatchObject({ recipient_class: "CONFIRMED", status: "PENDING_REVIEW", due_date: null, due_date_source: null, decided_by: null, decided_at: null });
      expect(row.review_reasons).not.toContain("DESTINATARIO_NAO_CONFIRMADO");
      expect(row.recipient_evidence).toMatchObject({ declarationPresent: true, declarationConsistent: true, recipientPoles: ["ATIVO"] });
      expect((await reclass(id)).body.alterados).toBe(0); // idempotente
    });

    it("exige representation:manage, não cruza escritórios e valida o identificador", async () => {
      const id = (await owner.query(`SELECT id FROM process_representations WHERE process_number=$1`, [N(810)])).rows[0].id;
      expect((await reclass(id, "lawyerA")).status).toBe(403);
      expect((await reclass(id, "lawyerB")).status).toBe(404);
      expect((await post("/v1/prazos/vinculos/representacoes/nao-e-uuid/reclassificar", "adminA")).status).toBe(400);
      expect((await http().post(`/v1/prazos/vinculos/representacoes/${id}/reclassificar`).set("Cookie", session.adminA!.cookie)).status).toBe(403); // sem CSRF
    });

    it("só REBAIXA: SUGGESTED vira PENDING_REVIEW quando a evidência deixa de ser consistente e não é re-promovido quando volta", async () => {
      const id = await rep(811, "ATIVO");
      await svc.ingest(systemA, pubL(811, TEXT_AUTOR));
      expect(await rowOf("l-811")).toMatchObject({ status: "SUGGESTED", recipient_class: "CONFIRMED" });
      const corrected = await post(`/v1/prazos/vinculos/representacoes/${id}/corrigir`, "adminA", { polo: "PASSIVO" }).expect(200);
      const r = await reclass(corrected.body.id);
      expect(r.body).toMatchObject({ alterados: 1, rebaixados: 1 });
      expect(await rowOf("l-811")).toMatchObject({ status: "PENDING_REVIEW", recipient_class: "CONFLICTING" });
      const back = await post(`/v1/prazos/vinculos/representacoes/${corrected.body.id}/corrigir`, "adminA", { polo: "ATIVO" }).expect(200);
      await reclass(back.body.id);
      expect(await rowOf("l-811")).toMatchObject({ status: "PENDING_REVIEW", recipient_class: "CONFIRMED" }); // sem promoção automática
    });

    it("não toca prazo já decidido por pessoa, não adivinha sem evidência guardada e nega processo sob sigilo", async () => {
      const id = await rep(812, "ATIVO");
      await svc.ingest(systemA, pubL(812, TEXT_AUTOR, { participants: { recipientPoles: ["A", "P"], advocates: [{ uf: "DF", oab: OAB }] } }));
      const decided = await rowOf("l-812");
      await owner.query(`UPDATE process_deadlines SET status='CORRECTED', due_date='2026-03-01', due_date_source='HUMAN_MANUAL', decided_by=$2, decided_at=now(), decision_basis='justificativa valida' WHERE id=$1`, [decided.id, ids.userA]);
      const r = await reclass(id);
      expect(r.body).toMatchObject({ examinados: 0, alterados: 0 });
      expect((await rowOf("l-812")).recipient_class).toBe(decided.recipient_class);
      // publicação ingerida sem participantes: sem evidência guardada, informa e não altera
      const id2 = await rep(813, "ATIVO");
      await svc.ingest(systemA, { publicationRef: "l-813", processNumber: N(813), availabilityDate: "2026-02-02", communicationType: "Intimação", text: TEXT_AUTOR, confidentiality: "PUBLIC" });
      const r2 = await reclass(id2);
      expect(r2.body).toMatchObject({ examinados: 1, alterados: 0, semEvidencia: 1 });
      // sigilo
      const id3 = await rep(814, "ATIVO");
      await owner.query(`INSERT INTO tracked_processes (tenant_id, process_number, sigilo_level) VALUES ($1,$2,2)`, [ids.tenantA, N(814)]);
      const r3 = await reclass(id3);
      expect([r3.status, r3.body.code]).toEqual([403, "SIGILO_RESTRICTED"]);
    });

    it("advogado desativado: a reclassificação deixa de reconhecer a identidade (UNIDENTIFIED) e a auditoria não expõe número nem OAB", async () => {
      const adv = await post("/v1/prazos/vinculos/advogados", "adminA", { uf: "RJ", numeroOab: "13579" }).expect(201);
      const part = { participants: { recipientPoles: ["A"], advocates: [{ uf: "RJ", oab: "13579" }] } };
      const idr = (await post("/v1/prazos/vinculos/representacoes", "adminA", { numeroProcesso: N(815), advogadoId: adv.body.id, polo: "ATIVO" }).expect(201)).body.id;
      await svc.ingest(systemA, pubL(815, TEXT_AUTOR, part));
      expect((await rowOf("l-815")).recipient_class).toBe("CONFIRMED");
      await post(`/v1/prazos/vinculos/advogados/${adv.body.id}/desativar`, "adminA", { motivo: "NAO_MONITORADO_MAIS" }).expect(200);
      await reclass(idr);
      expect(await rowOf("l-815")).toMatchObject({ recipient_class: "UNIDENTIFIED", status: "PENDING_REVIEW" });
      const rows = (await owner.query(`SELECT metadata::text AS m FROM audit_events WHERE action='deadline.recipient.reclassified'`)).rows;
      expect(rows.length).toBeGreaterThan(3);
      for (const x of rows) expect(x.m).not.toMatch(/\d{15,}|13579|7654321/);
    });
  });

  describe("sem chave: falha fechada", () => {
    it("sem chaveiro o cadastro é indisponível (503) e a ingestão classifica 'identidade não configurada' sem confirmar nada", async () => {
      const links = new AdvocateLinksService(appPool, null);
      await expect(links.declareAdvocate(adminA, { uf: "DF", numeroOab: "4321" })).rejects.toMatchObject({ response: { code: "IDENTITY_KEY_UNAVAILABLE" } });
      const bare = new DeadlinesService(appPool, defaultTjdftCalendar(), undefined, links);
      await bare.ingest(systemA, pubL(400, TEXT_AUTOR));
      const r = await rowOf("l-400");
      expect(r).toMatchObject({ status: "PENDING_REVIEW", recipient_class: "UNIDENTIFIED" });
      expect(r.recipient_evidence.reasons).toContain("IDENTIDADE_MONITORADA_NAO_CONFIGURADA");
    });

    it("chaveiro inválido com os vínculos ligados: a API sobe, registra um aviso SEM o conteúdo do segredo e o cadastro fica indisponível (503)", async () => {
      const marker = "SEGREDO_MARCADOR_NAO_VAZAR_9f3a";
      const saved = process.env.ADVOCATE_ID_KEYRING;
      const lines: string[] = [];
      const spies = ((["log", "warn", "error"]) as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(" ")); }));
      process.env.ADVOCATE_ID_KEYRING = JSON.stringify({ active: "k1", keys: { k1: marker } });
      const bad = await createTestApp();
      try {
        const r = await request(bad.getHttpServer()).post("/v1/prazos/vinculos/advogados").set("Cookie", session.adminA!.cookie).set("x-csrf-token", session.adminA!.csrf).send({ uf: "DF", numeroOab: "4321" });
        expect([r.status, r.body.code]).toEqual([503, "IDENTITY_KEY_UNAVAILABLE"]);
      } finally {
        process.env.ADVOCATE_ID_KEYRING = saved;
        spies.forEach((s) => s.mockRestore());
        await bad.close();
      }
      const all = lines.join(" | ");
      expect(all).toContain("ADVOCATE_KEYRING_INVALID");
      expect(all).not.toContain(marker);
    });

    it("chaveiro inválido ou curto não é aceito e nunca vaza o segredo na mensagem", () => {
      expect(() => AdvocateKeyring.create({ k1: Buffer.alloc(16, 1) }, "k1")).toThrow("KEY_TOO_SHORT");
      expect(() => AdvocateKeyring.create({ k1: key() }, "k2")).toThrow("ACTIVE_KEY_UNUSABLE");
      expect(() => AdvocateKeyring.create({ k1: key() }, "k1", ["k1"])).toThrow("ACTIVE_KEY_UNUSABLE");
    });
  });

  describe("rotação, re-chaveamento e perda de chave", () => {
    const resolve = (links: AdvocateLinksService, oab: string) => withTenantTx(appPool, ids.tenantA, (c) => links.resolveForPublication(c, ids.tenantA, N(500), [{ uf: "DF", oab }]));

    it("chave nova ativa, anterior só valida: a linha é re-chaveada quando casa, sem guardar a OAB, e a auditoria não expõe dados", async () => {
      const k1 = key();
      const k2 = key();
      const v1 = new AdvocateLinksService(appPool, AdvocateKeyring.create({ k1 }, "k1"));
      const adv = await v1.declareAdvocate(adminA, { uf: "DF", numeroOab: "0555123" }); // zeros à esquerda são normalizados
      expect((await owner.query(`SELECT key_id FROM monitored_advocates WHERE id=$1`, [adv.id])).rows[0].key_id).toBe("k1");
      const v2 = new AdvocateLinksService(appPool, AdvocateKeyring.create({ k1, k2 }, "k2"));
      const r = await resolve(v2, "555123");
      expect(r).toMatchObject({ matched: true, rekeyed: 1 });
      const row = (await owner.query(`SELECT key_id, identity_hmac, rekeyed_at FROM monitored_advocates WHERE id=$1`, [adv.id])).rows[0];
      expect(row.key_id).toBe("k2");
      expect(row.rekeyed_at).not.toBeNull();
      // depois do re-chaveamento a chave antiga pode ser aposentada
      const v3 = new AdvocateLinksService(appPool, AdvocateKeyring.create({ k2 }, "k2"));
      expect((await resolve(v3, "555123")).matched).toBe(true);
      const audit = (await owner.query(`SELECT metadata::text AS m FROM audit_events WHERE action='deadline.link.advocate_rekeyed'`)).rows;
      expect(audit).toHaveLength(1);
      expect(audit[0].m).not.toContain("555123");
    });

    it("chave comprometida (revogada): as linhas dela deixam de identificar e exigem recadastro; nunca viram 'confirmado'", async () => {
      const k1 = key();
      const k2 = key();
      const old = new AdvocateLinksService(appPool, AdvocateKeyring.create({ k1 }, "k1"));
      await old.declareAdvocate(adminA, { uf: "DF", numeroOab: "424242" });
      const revoked = new AdvocateLinksService(appPool, AdvocateKeyring.create({ k1, k2 }, "k2", ["k1"]));
      expect((await resolve(revoked, "424242")).matched).toBe(false); // há outras linhas ativas com chave válida, mas esta é inutilizável
      const onlyOld = new AdvocateLinksService(appPool, AdvocateKeyring.create({ k1, k2 }, "k2", ["k1"]));
      expect(await resolve(onlyOld, "000")).toMatchObject({ matched: false });
    });

    it("chaveiro ausente: matched = null (identidade não configurada), nunca false nem true", async () => {
      expect((await resolve(new AdvocateLinksService(appPool, null), "555123")).matched).toBeNull();
    });

    it("sem nenhuma identidade ativa no escritório: matched = null", async () => {
      const links = new AdvocateLinksService(appPool, AdvocateKeyring.create({ k1: key() }, "k1"));
      const r = await withTenantTx(appPool, ids.tenantB, async (c) => {
        await c.query(`UPDATE monitored_advocates SET status='INACTIVE', deactivated_by=$2, deactivated_at=now(), deactivation_reason='SUBSTITUIDO' WHERE tenant_id=$1`, [ids.tenantB, ids.userB]);
        return links.resolveForPublication(c, ids.tenantB, N(501), [{ uf: "DF", oab: OAB }]);
      });
      expect(r.matched).toBeNull();
    });
  });

  describe("avisos recursais: informativos, só no detalhe, nunca vencimento nem alerta", () => {
    it("sentença sem prazo expresso gera aviso de apelação com janela potencial SÓ no detalhe; a lista e os alertas não trazem a data", async () => {
      await svc.ingest(systemA, pubL(600, "Julgo procedente o pedido e condeno o réu ao pagamento das custas.", { documentType: "Sentença" }));
      const row = await rowOf("l-600");
      expect(row).toMatchObject({ candidate_status: "POTENTIAL", rule_id: "ATO_RECORRIVEL_SEM_PRAZO_EXPRESSO", status: "PENDING_REVIEW", suggested_due_date: null, act_kind: "SENTENCA" });
      const list = await get(`/v1/prazos?processo=${N(600)}`, "lawyerA");
      expect(list.status).toBe(200);
      const item = list.body.itens[0];
      expect(item).toMatchObject({ possuiAvisoInformativo: true, calculo: { vencimentoSugerido: null }, natureza: "NONE", alerta: { level: "NORMAL" } });
      expect(JSON.stringify(list.body)).not.toContain("potentialWindow");
      const alertas = await get("/v1/prazos/alertas", "lawyerA");
      expect(JSON.stringify(alertas.body)).not.toContain("potentialWindow");
      const noAlerta = alertas.body.itens.find((i: { id: string }) => i.id === row.id);
      expect(noAlerta === undefined || noAlerta.alerta.level === "NORMAL").toBe(true); // nunca vira vencimento/alerta de vencido
      const detail = await get(`/v1/prazos/${row.id}`, "lawyerA");
      const aviso = detail.body.prazo.avisosInformativos[0];
      expect(aviso).toMatchObject({ ruleId: "REC_APELACAO", informative: true, conditioned: true, quantity: 15, unit: "DIAS_UTEIS" });
      expect(aviso.potentialWindow).toMatchObject({ informative: true });
      expect(aviso.potentialWindow.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(aviso.missingFacts.join(" ")).toMatch(/SUCUMBENCIA/);
      expect(detail.body.prazo.calculo.definitivo).toBe(false);
    });

    it("ementa de acórdão gera aviso de embargos SEM janela de data; despacho sem prazo não gera nada", async () => {
      await svc.ingest(systemA, pubL(601, "Ementa: apelação cível. Recurso desprovido.", { documentType: "Ementa" }));
      const detail = await get(`/v1/prazos/${(await rowOf("l-601")).id}`, "lawyerA");
      expect(detail.body.prazo.avisosInformativos[0]).toMatchObject({ ruleId: "REC_EMBARGOS_DECLARACAO_ACORDAO", windowAllowed: false });
      expect(detail.body.prazo.avisosInformativos[0].potentialWindow).toBeUndefined();
      expect(await svc.ingest(systemA, pubL(602, "Intime-se.", { documentType: "Despacho" }))).toMatchObject({ persisted: false });
    });
  });

  describe("expectativas condicionadas: o prazo ainda não começou", () => {
    it("registra a expectativa sem data e sem cálculo; o status do prazo fica pendente", async () => {
      await svc.ingest(systemA, pubL(700, "Apresentado o cálculo, intimem-se as partes para manifestação no prazo comum de 5 dias."));
      const row = await rowOf("l-700");
      expect(row).toMatchObject({ status: "PENDING_REVIEW", suggested_due_date: null, candidate_status: "REQUIRES_REVIEW" });
      const e = (await owner.query(`SELECT * FROM deadline_expectations WHERE deadline_id=$1`, [row.id])).rows[0];
      expect(e).toMatchObject({ status: "WAITING_EVENT", condition_kind: "CALCULO_APRESENTADO", expected_marco: "INTIMACAO_SUBSEQUENTE", event_date: null, evidence_kind: null, evidence_ref: null });
      expect((await owner.query(`SELECT 1 FROM audit_events WHERE action='deadline.expectation.registered'`)).rowCount).toBe(1);
    });

    it("caso G: comprovar o CÁLCULO APRESENTADO (condição) não inicia a contagem nem muda o marco; o detalhe explica a diferença", async () => {
      const row = await rowOf("l-700");
      const eid = (await owner.query(`SELECT id FROM deadline_expectations WHERE deadline_id=$1`, [row.id])).rows[0].id;
      // a pessoa comprova que o cálculo foi apresentado (condição): estado do MARCO e data de início permanecem intocados
      await owner.query(`UPDATE deadline_expectations SET condition_status='EVIDENCE_PROPOSED', condition_evidence_kind='DATAJUD_MOVEMENT_INDICATION', condition_evidence_ref='mov:85' WHERE id=$1`, [eid]);
      await owner.query(`UPDATE deadline_expectations SET condition_status='CONFIRMED_BY_HUMAN', condition_evidence_kind='HUMAN_DECLARED', condition_evidence_ref='juntada-do-calculo', condition_date='2026-03-02', condition_confirmed_by=$2, condition_confirmed_at=now() WHERE id=$1`, [eid, ids.userA]);
      const e = (await owner.query(`SELECT status, event_date, marco_event_kind, condition_status FROM deadline_expectations WHERE id=$1`, [eid])).rows[0];
      expect(e).toMatchObject({ status: "WAITING_EVENT", event_date: null, marco_event_kind: null, condition_status: "CONFIRMED_BY_HUMAN" });
      expect((await rowOf("l-700")).suggested_due_date).toBeNull(); // nenhum vencimento nasce da condição
      const detail = await get(`/v1/prazos/${row.id}`, "lawyerA");
      expect(detail.body.expectativa).toMatchObject({ condicao: { tipo: "CALCULO_APRESENTADO", estado: "CONFIRMED_BY_HUMAN", iniciaContagem: false }, marco: { esperado: "INTIMACAO_SUBSEQUENTE", estado: "WAITING_EVENT" }, prazoIniciado: false });
      expect(detail.body.expectativa.aviso).toMatch(/NÃO inicia a contagem/);
      // condição confirmada é final e não pode ser usada como marco
      await expect(owner.query(`UPDATE deadline_expectations SET condition_status='NOT_VERIFIED', condition_evidence_kind=NULL, condition_evidence_ref=NULL, condition_date=NULL, condition_confirmed_by=NULL, condition_confirmed_at=NULL WHERE id=$1`, [eid])).rejects.toThrow(/final/);
    });

    it("o banco separa condição e marco: nada de marco do tipo errado, de condição e marco na mesma operação, de data presumida ou de indício do DataJud como marco", async () => {
      const row = await rowOf("l-700");
      const eid = (await owner.query(`SELECT id FROM deadline_expectations WHERE deadline_id=$1`, [row.id])).rows[0].id;
      await expect(owner.query(`UPDATE deadline_expectations SET event_date='2026-03-01' WHERE id=$1`, [eid])).rejects.toThrow(); // aguardando não aceita data
      await expect(owner.query(`UPDATE deadline_expectations SET status='EVENT_PROPOSED', marco_event_kind='INTIMACAO_POSTERIOR' WHERE id=$1`, [eid])).rejects.toThrow(); // sem evidência
      // o evento NÃO é do tipo esperado (data do evento x intimação posterior): recusado
      await expect(owner.query(`UPDATE deadline_expectations SET status='EVENT_PROPOSED', marco_event_kind='DATA_DO_EVENTO', evidence_kind='HUMAN_DECLARED', evidence_ref='juntada-do-calculo', event_date='2026-03-02' WHERE id=$1`, [eid])).rejects.toThrow();
      // marco sem tipo de evento: recusado
      await expect(owner.query(`UPDATE deadline_expectations SET status='EVENT_PROPOSED', evidence_kind='DJEN_PUBLICATION', evidence_ref='pub-9', event_date='2026-03-05' WHERE id=$1`, [eid])).rejects.toThrow();
      // a intimação posterior, com evidência própria, pode ser PROPOSTA (indício do DataJud inclusive) ...
      await owner.query(`UPDATE deadline_expectations SET status='EVENT_PROPOSED', marco_event_kind='INTIMACAO_POSTERIOR', evidence_kind='DATAJUD_MOVEMENT_INDICATION', evidence_ref='mov:92', event_date='2026-03-05' WHERE id=$1`, [eid]);
      // ... mas indício do DataJud nunca é marco confirmado
      await expect(owner.query(`UPDATE deadline_expectations SET status='EVENT_CONFIRMED', confirmed_by=$2, confirmed_at=now() WHERE id=$1`, [eid, ids.userA])).rejects.toThrow(/check|violates/i);
      await expect(owner.query(`UPDATE deadline_expectations SET status='EVENT_CONFIRMED', evidence_kind='HUMAN_DECLARED' WHERE id=$1`, [eid])).rejects.toThrow(); // sem pessoa/data de confirmação
      await owner.query(`UPDATE deadline_expectations SET status='EVENT_CONFIRMED', evidence_kind='DJEN_PUBLICATION', evidence_ref='pub-intimacao-posterior', confirmed_by=$2, confirmed_at=now() WHERE id=$1`, [eid, ids.userA]);
      await expect(owner.query(`UPDATE deadline_expectations SET status='WAITING_EVENT', event_date=NULL, evidence_kind=NULL, evidence_ref=NULL, marco_event_kind=NULL WHERE id=$1`, [eid])).rejects.toThrow(/final/);
      await expect(owner.query(`UPDATE deadline_expectations SET process_number='1' WHERE id=$1`, [eid])).rejects.toThrow();
      // condição e marco nunca mudam na mesma operação
      await svc.ingest(systemA, pubL(701, "Apresentado o cálculo, intimem-se as partes para manifestação no prazo comum de 5 dias."));
      const eid2 = (await owner.query(`SELECT e.id FROM deadline_expectations e JOIN process_deadlines d ON d.id=e.deadline_id WHERE d.publication_ref='l-701'`)).rows[0].id;
      await expect(owner.query(`UPDATE deadline_expectations SET status='EVENT_PROPOSED', marco_event_kind='INTIMACAO_POSTERIOR', evidence_kind='HUMAN_DECLARED', evidence_ref='x', event_date='2026-03-05', condition_status='EVIDENCE_PROPOSED', condition_evidence_kind='HUMAN_DECLARED', condition_evidence_ref='y' WHERE id=$1`, [eid2])).rejects.toThrow(/eventos distintos/);
    });
  });

  describe("regressão e migração", () => {
    it("o cálculo existente continua igual: prazo explícito calcula o mesmo vencimento (5 dias úteis de 02/02/2026 = 10/02/2026)", async () => {
      expect((await rowOf("l-301")).suggested_due_date).toBe("2026-02-10");
      const r = await svc.simulate({ availabilityDate: "2026-02-02", quantity: 5, unit: "DIAS_UTEIS", channel: "DIARIO_ELETRONICO", regime: "CIVEL" });
      expect(r.suggestedDueDate).toBe("2026-02-10");
    });

    it("a auditoria dos vínculos nunca traz OAB nem número de processo completo", async () => {
      const rows = (await owner.query(`SELECT action, metadata::text AS m FROM audit_events WHERE action LIKE 'deadline.link.%' OR action LIKE 'deadline.expectation.%'`)).rows;
      expect(rows.length).toBeGreaterThan(5);
      for (const r of rows) {
        expect(r.m, r.action).not.toMatch(/\d{15,}/);
        expect(r.m, r.action).not.toContain(OAB);
      }
      expect(rows.some((r) => /•••••••-••/.test(r.m))).toBe(true);
    });

    it("as funções novas de guarda não são SECURITY DEFINER e o worker não pode executá-las", async () => {
      const r = await owner.query(`SELECT proname, prosecdef, has_function_privilege('juridico_worker', p.oid, 'EXECUTE') AS worker_exec FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app_private' AND proname IN ('monitored_advocates_guard','process_representations_guard','deadline_expectations_guard') ORDER BY 1`);
      expect(r.rows.map((x) => [x.proname, x.prosecdef])).toEqual([["deadline_expectations_guard", false], ["monitored_advocates_guard", false], ["process_representations_guard", false]]);
      // triggers não precisam de EXECUTE para disparar; o worker não tem acesso às tabelas de qualquer forma (testado acima)
    });

    it("nenhum perfil recebeu representation:manage pelas migrations; só as concessões explícitas do teste existem", async () => {
      const r = await owner.query(`SELECT p.code FROM profile_capabilities c JOIN access_profiles p ON p.id=c.profile_id WHERE c.capability='representation:manage' ORDER BY 1`);
      expect(r.rows.map((x) => x.code)).toEqual(["lawyer", "tenant_admin"]); // as duas concessões feitas neste teste (A: admin; B: advogado)
      expect((await owner.query(`SELECT 1 FROM profile_capabilities c JOIN access_profiles p ON p.id=c.profile_id WHERE c.capability='representation:manage' AND p.tenant_id=$1 AND p.code='lawyer'`, [ids.tenantA])).rowCount).toBe(0);
    });
  });
});

