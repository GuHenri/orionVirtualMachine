import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pg from "pg";
import { hash } from "bcryptjs";
import type { INestApplication } from "@nestjs/common";
import { PROFILE_CAPABILITIES } from "@juridico-ia/contracts";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { CollectionOrchestrator } from "../src/modules/legal-integrations/collection/collection.orchestrator";
import { datajudHit, datajudResult, movimentos } from "../src/modules/legal-integrations/collection/collection.fixtures";
import type { CollectionQuery, DiscoveryPage } from "../src/modules/legal-integrations/collection/collection.ports";
import { PgCollectionWorkStore } from "../src/modules/legal-integrations/collection/pg-collection.store";
import { createTestApp } from "./create-app";
import { fixtures, ids, seedSyntheticTenants, SYNTHETIC_PASSWORD } from "./fixtures";

const OAB = "77777";
const N = (i: number) => String(i).padStart(20, "0");

function cookieHeader(setCookie: string[] | string | undefined): string {
  return (Array.isArray(setCookie) ? setCookie : [setCookie ?? ""]).map((c) => c.split(";")[0] ?? "").join("; ");
}
function csrfFrom(setCookie: string[] | string | undefined): string {
  return (Array.isArray(setCookie) ? setCookie.join(";") : (setCookie ?? "")).match(/jcsrf=([^;]+)/)?.[1] ?? "";
}

describe("API da coleta processual", () => {
  let db: ScratchDb;
  let app: INestApplication;
  let owner: pg.Client;
  let workerPool: pg.Pool;
  const session: Record<string, { cookie: string; csrf: string }> = {};
  const READONLY_EMAIL = "readonly.alpha@example.test";

  const http = () => request(app.getHttpServer());
  const post = (path: string, who: string, body: unknown = {}) =>
    http().post(path).set("Cookie", session[who]!.cookie).set("x-csrf-token", session[who]!.csrf).send(body as object);
  const get = (path: string, who: string) => http().get(path).set("Cookie", session[who]!.cookie);

  async function login(who: string, email: string, _slug: string) {
    const res = await http().post("/v1/auth/entrar").send({ email, password: SYNTHETIC_PASSWORD }).expect(200);
    session[who] = { cookie: cookieHeader(res.headers["set-cookie"]), csrf: csrfFrom(res.headers["set-cookie"]) };
  }

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    await seedSyntheticTenants(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    workerPool = new pg.Pool({ connectionString: db.workerUrl, max: 2 });
    // usuário sem a capability de coleta (perfil somente leitura) no escritório A
    const pw = await hash(SYNTHETIC_PASSWORD, 4);
    const prof = (await owner.query(`INSERT INTO access_profiles (tenant_id, code, name) VALUES ($1,'readonly','Leitura') RETURNING id`, [ids.tenantA])).rows[0].id;
    for (const cap of PROFILE_CAPABILITIES.readonly) await owner.query(`INSERT INTO profile_capabilities (profile_id, capability) VALUES ($1,$2)`, [prof, cap]);
    const user = (await owner.query(`INSERT INTO users (tenant_id, email, password_hash, display_name) VALUES ($1,$2,$3,'Leitor') RETURNING id`, [ids.tenantA, READONLY_EMAIL, pw])).rows[0].id;
    await owner.query(`INSERT INTO memberships (tenant_id, user_id, profile_id) VALUES ($1,$2,$3)`, [ids.tenantA, user, prof]);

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
      LEGAL_LAB_ENABLED: "true",
      COLLECTION_ENABLED: "true",
    });
    app = await createTestApp();
    await login("lawyerA", fixtures.tenantA.email, fixtures.tenantA.slug);
    await login("adminA", fixtures.tenantA.adminEmail, fixtures.tenantA.slug);
    await login("readonlyA", READONLY_EMAIL, fixtures.tenantA.slug);
    await login("lawyerB", fixtures.tenantB.email, fixtures.tenantB.slug);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await Promise.allSettled([owner?.end(), workerPool?.end()]);
    await db?.stop();
  });

  /** O worker real (orquestrador + adaptador PG) processa o que a API enfileirou, com fontes simuladas. */
  async function processWithWorker(numbers: string[], answer: (n: string) => ReturnType<typeof datajudResult>) {
    const orch = new CollectionOrchestrator({
      store: new PgCollectionWorkStore(workerPool),
      workerId: "w-api-test",
      datajud: { searchByNumber: async (n) => answer(n) },
      discovery: {
        fetchPage: async (_q: CollectionQuery): Promise<DiscoveryPage> => ({
          processes: numbers.map((numero) => ({ numero, ultimaPublicacao: "2026-11-01" })),
          descartados: 0, totalNaFonte: numbers.length, totalTruncado: false, proximaPagina: null, janelaEsgotada: false, failure: null,
        }),
      },
      config: { datajudMinIntervalMs: 0, discoveryMinIntervalMs: 0 },
    });
    await orch.runUntilIdle();
  }

  describe("acesso", () => {
    it("exige sessão", async () => {
      await http().post("/v1/lab/coleta").send({ numeroOab: OAB, ufOab: "DF" }).expect(401);
      await http().get(`/v1/lab/coleta/${ids.tenantA}`).expect(401);
    });

    it("exige CSRF nos POST", async () => {
      const r = await http().post("/v1/lab/coleta").set("Cookie", session.lawyerA!.cookie).send({ numeroOab: OAB, ufOab: "DF" });
      expect([r.status, r.body.code]).toEqual([403, "CSRF"]);
    });

    it("perfil sem matter:manage é negado e a negação é auditada", async () => {
      const r = await post("/v1/lab/coleta", "readonlyA", { numeroOab: OAB, ufOab: "DF" });
      expect([r.status, r.body.code]).toEqual([403, "ACCESS_DENIED"]);
      expect((await get(`/v1/lab/coleta/${ids.tenantA}`, "readonlyA")).status).toBe(403);
      const denied = await owner.query(`SELECT 1 FROM audit_events WHERE tenant_id=$1 AND action='authorization.denied' AND entity='collection_run'`, [ids.tenantA]);
      expect(denied.rowCount).toBeGreaterThan(0);
      expect((await owner.query(`SELECT 1 FROM collection_runs`)).rowCount).toBe(0);
    });

    it("desligada por padrão: sem COLLECTION_ENABLED nada é criado", async () => {
      const saved = process.env.COLLECTION_ENABLED;
      delete process.env.COLLECTION_ENABLED;
      const off = await createTestApp();
      try {
        const res = await request(off.getHttpServer()).post("/v1/auth/entrar").send({ email: fixtures.tenantA.email, password: SYNTHETIC_PASSWORD }).expect(200);
        const cookie = cookieHeader(res.headers["set-cookie"]);
        const csrf = csrfFrom(res.headers["set-cookie"]);
        const r = await request(off.getHttpServer()).post("/v1/lab/coleta").set("Cookie", cookie).set("x-csrf-token", csrf).send({ numeroOab: OAB, ufOab: "DF" });
        expect([r.status, r.body.code]).toEqual([403, "COLLECTION_DISABLED"]);
        expect((await owner.query(`SELECT 1 FROM collection_runs`)).rowCount).toBe(0);
      } finally {
        await off.close();
        process.env.COLLECTION_ENABLED = saved;
      }
    });
  });

  describe("fluxo", () => {
    let runId = "";

    it("valida a entrada", async () => {
      for (const body of [{}, { numeroOab: "ABC", ufOab: "DF" }, { numeroOab: OAB, ufOab: "D" }, { numeroOab: OAB, ufOab: "DF", itensPorPagina: 50 }, { numeroOab: OAB, ufOab: "DF", modo: "X" }]) {
        const r = await post("/v1/lab/coleta", "lawyerA", body);
        expect([r.status, r.body.code]).toEqual([400, "VALIDATION_ERROR"]);
      }
      expect((await owner.query(`SELECT 1 FROM collection_runs`)).rowCount).toBe(0);
    });

    it("cria a execução no tenant da sessão (202), ignora tenant do corpo e não devolve a OAB", async () => {
      const r = await post("/v1/lab/coleta", "lawyerA", { numeroOab: OAB, ufOab: "df", tenantId: ids.tenantB });
      expect(r.status).toBe(202);
      expect(r.body.reutilizada).toBe(false);
      runId = r.body.run.id;
      expect(r.body.run).toMatchObject({ status: "QUEUED", modo: "FULL", origem: "HUMAN", descobertaConcluida: false });
      expect(JSON.stringify(r.body)).not.toContain(OAB);

      const row = (await owner.query(`SELECT tenant_id, requested_by, query, query_fingerprint FROM collection_runs WHERE id=$1`, [runId])).rows[0];
      expect(row.tenant_id).toBe(ids.tenantA);
      expect(row.requested_by).toBe(ids.userA);
      expect(row.query).toEqual({ numeroOab: OAB, ufOab: "DF", itensPorPagina: 100 });
      expect(row.query_fingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(row.query_fingerprint).not.toContain(OAB);

      const audit = (await owner.query(`SELECT actor_user_id, origin, metadata FROM audit_events WHERE entity_id=$1 AND action='collection.run.requested'`, [runId])).rows;
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actor_user_id: ids.userA, origin: "api", metadata: { mode: "FULL", itensPorPagina: 100 } });
      expect(JSON.stringify(audit[0])).not.toContain(OAB);
    });

    it("segunda solicitação para a mesma consulta devolve a execução ativa (200), sem duplicar", async () => {
      const r = await post("/v1/lab/coleta", "adminA", { numeroOab: OAB, ufOab: "DF" });
      expect([r.status, r.body.reutilizada, r.body.run.id]).toEqual([200, true, runId]);
      expect((await owner.query(`SELECT 1 FROM collection_runs WHERE tenant_id=$1`, [ids.tenantA])).rowCount).toBe(1);
    });

    it("outro escritório não vê, não retoma e não colide com a execução; pode coletar a mesma OAB por conta própria", async () => {
      expect((await get(`/v1/lab/coleta/${runId}`, "lawyerB")).status).toBe(404);
      expect((await get(`/v1/lab/coleta/${runId}/itens`, "lawyerB")).status).toBe(404);
      expect((await post(`/v1/lab/coleta/${runId}/retomar`, "lawyerB")).status).toBe(404);
      const own = await post("/v1/lab/coleta", "lawyerB", { numeroOab: OAB, ufOab: "DF" });
      expect([own.status, own.body.reutilizada]).toEqual([202, false]);
      expect(own.body.run.id).not.toBe(runId);
      expect((await get(`/v1/lab/coleta/${own.body.run.id}`, "lawyerA")).status).toBe(404);
      await owner.query(`UPDATE collection_runs SET status='CANCELLED' WHERE id=$1`, [own.body.run.id]);
    });

    it("identificador inválido é 400 e inexistente é 404", async () => {
      expect((await get("/v1/lab/coleta/nao-e-uuid", "lawyerA")).status).toBe(400);
      expect((await get(`/v1/lab/coleta/${ids.userA}`, "lawyerA")).status).toBe(404);
    });

    it("sem pausa, retomar é recusado (409)", async () => {
      const r = await post(`/v1/lab/coleta/${runId}/retomar`, "lawyerA");
      expect([r.status, r.body.code]).toEqual([409, "NOT_RESUMABLE"]);
    });

    it("acompanha o andamento enquanto o worker processa; resultado final com lacunas explícitas", async () => {
      const before = await get(`/v1/lab/coleta/${runId}`, "lawyerA").expect(200);
      expect(before.body.run.progresso).toMatchObject({ total: 0, completa: false });

      const numbers = Array.from({ length: 10 }, (_, i) => N(i + 1));
      await processWithWorker(numbers, (n) => {
        const i = Number(n);
        if (i <= 5) return datajudResult({ processos: [datajudHit({ numeroProcesso: n, movimentos: movimentos(3) })] });
        if (i <= 7) return datajudResult({ processos: [], total: 0 });
        if (i === 8) return datajudResult({ processos: [datajudHit({ numeroProcesso: n, nivelSigilo: 1 })] });
        return datajudResult({ failure: "BAD_REQUEST" });
      });

      const after = (await get(`/v1/lab/coleta/${runId}`, "lawyerA").expect(200)).body.run;
      expect(after.status).toBe("COMPLETED_WITH_GAPS");
      expect(after.descobertaConcluida).toBe(true);
      expect(after.progresso.total).toBe(10);
      expect(after.progresso.contagens).toMatchObject({ CONCLUSIVE_DATA: 5, CONCLUSIVE_NOT_FOUND: 2, SKIPPED_SIGILO: 1, FAILED_PERMANENT: 2, PENDING: 0 });
      expect(after.progresso).toMatchObject({ completa: true, abertos: 0 });
      expect(after.finalizadaEm).not.toBeNull();
      expect(JSON.stringify(after)).not.toContain(OAB);
    });

    it("lista os processos com status e resultado, filtra e pagina, sem expor o conteúdo guardado", async () => {
      const page = (await get(`/v1/lab/coleta/${runId}/itens?limite=4&pagina=1`, "lawyerA").expect(200)).body;
      expect([page.total, page.limite, page.pagina, page.itens.length]).toEqual([10, 4, 1, 4]);
      expect(page.itens[0]).toMatchObject({ numeroProcesso: N(1), status: "CONCLUSIVE_DATA", tentativas: 1, resultado: { qualidade: "CONCLUSIVE", movimentos: 3 } });
      const last = (await get(`/v1/lab/coleta/${runId}/itens?limite=4&pagina=3`, "lawyerA").expect(200)).body;
      expect(last.itens.map((i: { numeroProcesso: string }) => i.numeroProcesso)).toEqual([N(9), N(10)]);
      const failed = (await get(`/v1/lab/coleta/${runId}/itens?status=FAILED_PERMANENT`, "lawyerA").expect(200)).body;
      expect(failed.itens.map((i: { motivo: string }) => i.motivo)).toEqual(["BAD_REQUEST", "BAD_REQUEST"]);
      expect(failed.itens.every((i: { resultado: unknown }) => i.resultado === null)).toBe(true);
      const notFound = (await get(`/v1/lab/coleta/${runId}/itens?status=CONCLUSIVE_NOT_FOUND`, "lawyerA").expect(200)).body;
      expect(notFound.itens[0].resultado.qualidade).toBe("NOT_FOUND");
      const sigilo = (await get(`/v1/lab/coleta/${runId}/itens?status=SKIPPED_SIGILO`, "lawyerA").expect(200)).body;
      expect(sigilo.itens[0].resultado).toMatchObject({ qualidade: "CONCLUSIVE", movimentos: 0 });
      const all = JSON.stringify(page) + JSON.stringify(failed) + JSON.stringify(sigilo);
      for (const leak of ["Vara", "Classe", "snapshot", OAB]) expect(all).not.toContain(leak);
    });

    it("valida filtros da listagem", async () => {
      for (const qs of ["limite=1000", "limite=0", "pagina=0", "status=QUALQUER"]) {
        expect((await get(`/v1/lab/coleta/${runId}/itens?${qs}`, "lawyerA")).status).toBe(400);
      }
    });

    it("retoma execução pausada (descoberta concluída → RUNNING) e audita", async () => {
      await owner.query(`UPDATE collection_runs SET status='PAUSED', pause_reason='UNAUTHORIZED', next_attempt_at=NULL WHERE id=$1`, [runId]);
      const paused = (await get(`/v1/lab/coleta/${runId}`, "lawyerA").expect(200)).body.run;
      expect(paused.pausa).toEqual({ motivo: "UNAUTHORIZED", retomaEm: null });
      const r = await post(`/v1/lab/coleta/${runId}/retomar`, "lawyerA").expect(201);
      expect(r.body.run).toMatchObject({ status: "RUNNING", pausa: null });
      expect((await owner.query(`SELECT 1 FROM audit_events WHERE entity_id=$1 AND action='collection.run.resumed' AND actor_user_id=$2`, [runId, ids.userA])).rowCount).toBe(1);
    });

    it("execução pausada antes de terminar a descoberta volta para a fila (QUEUED)", async () => {
      await owner.query(`UPDATE collection_runs SET status='COMPLETED_WITH_GAPS' WHERE id=$1`, [runId]);
      const created = await post("/v1/lab/coleta", "lawyerA", { numeroOab: "88888", ufOab: "DF" }).expect(202);
      await owner.query(`UPDATE collection_runs SET status='PAUSED', discovery_done=false WHERE id=$1`, [created.body.run.id]);
      const r = await post(`/v1/lab/coleta/${created.body.run.id}/retomar`, "lawyerA").expect(201);
      expect(r.body.run.status).toBe("QUEUED");
    });

    it("coleta incremental usa janela de descoberta com sobreposição a partir da última execução concluída", async () => {
      await owner.query(`UPDATE collection_runs SET status='CANCELLED' WHERE status IN ('QUEUED','RUNNING','PAUSED')`);
      await owner.query(`UPDATE collection_runs SET status='COMPLETED', created_at = '2026-11-10T12:00:00Z' WHERE id=$1`, [runId]);
      const r = await post("/v1/lab/coleta", "lawyerA", { numeroOab: OAB, ufOab: "DF", modo: "INCREMENTAL" }).expect(202);
      const q = (await owner.query(`SELECT query, mode FROM collection_runs WHERE id=$1`, [r.body.run.id])).rows[0];
      expect(q.mode).toBe("INCREMENTAL");
      expect(q.query.dataInicio).toBe("2026-11-03"); // 7 dias antes de 10/11
      const fresh = await post("/v1/lab/coleta", "lawyerA", { numeroOab: "99999", ufOab: "DF", modo: "INCREMENTAL" }).expect(202);
      expect((await owner.query(`SELECT query FROM collection_runs WHERE id=$1`, [fresh.body.run.id])).rows[0].query.dataInicio).toBeUndefined();
    });
  });
});
