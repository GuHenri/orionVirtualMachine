import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pg from "pg";
import type { INestApplication } from "@nestjs/common";
import type { PublicationInput } from "@juridico-ia/domain";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import type { DeadlinesService } from "../src/modules/deadlines/deadlines.service";
import { processOnce } from "../../worker/src/outbox";
import { createTestApp } from "./create-app";
import { fixtures, ids, seedSyntheticTenants, SYNTHETIC_PASSWORD } from "./fixtures";

/** Central de notificações (A1): API da caixa de entrada. Isolamento por tenant E por usuário; 100% sintético. */
pg.types.setTypeParser(1082, (v: string) => v);
const N = (i: number) => String(i).padStart(20, "0");
const pub = (n: number): PublicationInput => ({
  publicationRef: `pub-${n}`, processNumber: N(n), availabilityDate: "2026-02-02", communicationType: "Intimação",
  text: "Manifeste-se o autor no prazo de 5 (cinco) dias sobre a contestação.", confidentiality: "PUBLIC", recipientPoles: ["A"], monitoredAdvocateMatched: true, declaredPole: "ATIVO",
});
const cookieHeader = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc : [sc ?? ""]).map((c) => c.split(";")[0] ?? "").join("; ");
const csrfFrom = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc.join(";") : (sc ?? "")).match(/jcsrf=([^;]+)/)?.[1] ?? "";

describe("API de notificações (caixa de entrada)", () => {
  let db: ScratchDb;
  let app: INestApplication;
  let workerPool: pg.Pool;
  const session: Record<string, { cookie: string; csrf: string }> = {};
  const http = () => request(app.getHttpServer());
  const get = (path: string, who: string) => http().get(path).set("Cookie", session[who]!.cookie);
  const post = (path: string, who: string, csrf = true) => {
    const r = http().post(path).set("Cookie", session[who]!.cookie);
    return (csrf ? r.set("x-csrf-token", session[who]!.csrf) : r).send({});
  };

  async function login(who: string, email: string) {
    const res = await http().post("/v1/auth/entrar").send({ email, password: SYNTHETIC_PASSWORD }).expect(200);
    session[who] = { cookie: cookieHeader(res.headers["set-cookie"]), csrf: csrfFrom(res.headers["set-cookie"]) };
  }

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    await seedSyntheticTenants(db.ownerUrl);
    workerPool = new pg.Pool({ connectionString: db.workerUrl, max: 1 });
    workerPool.on("error", () => undefined);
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
    });
    app = await createTestApp();
    const svc = app.get<DeadlinesService>("DEADLINES_SERVICE");
    await svc.ingest({ kind: "system", tenantId: ids.tenantA }, pub(1));
    await svc.ingest({ kind: "system", tenantId: ids.tenantA }, pub(2));
    await processOnce(workerPool, "w-api", { limit: 50 });
    await login("a", fixtures.tenantA.email);
    await login("b", fixtures.tenantB.email);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await workerPool?.end();
    await db?.stop();
  });

  it("sem sessão: 401", async () => {
    await http().get("/v1/notificacoes").expect(401);
    await http().get("/v1/notificacoes/contagem").expect(401);
  });

  it("lista a caixa do próprio usuário com título e sem teor", async () => {
    const res = await get("/v1/notificacoes", "a").expect(200);
    expect(res.body.naoLidas).toBe(2);
    expect(res.body.itens).toHaveLength(2);
    // Número sempre mascarado, como na tela de Prazos (nunca o número completo).
    expect(JSON.stringify(res.body)).not.toContain(N(1));
    const item = res.body.itens.find((i: { processo: string }) => i.processo === "•••••••-••.0000.0.00.0001");
    expect(item).toMatchObject({ tipo: "deadline.review_required", titulo: "Novo prazo aguardando sua revisão", lidaEm: null });
    expect(item.prazoId).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(res.body)).not.toMatch(/Manifeste-se/);
    expect((await get("/v1/notificacoes/contagem", "a").expect(200)).body).toEqual({ naoLidas: 2 });
  });

  it("outro escritório não vê nem marca a notificação", async () => {
    expect((await get("/v1/notificacoes", "b").expect(200)).body).toMatchObject({ itens: [], naoLidas: 0 });
    const alvo = (await get("/v1/notificacoes", "a")).body.itens[0].id as string;
    await post(`/v1/notificacoes/${alvo}/lida`, "b").expect(404);
    expect((await get("/v1/notificacoes/contagem", "a")).body.naoLidas).toBe(2);
  });

  it("marcar como lida exige CSRF, valida o id e é idempotente", async () => {
    const alvo = (await get("/v1/notificacoes", "a")).body.itens[0].id as string;
    await post(`/v1/notificacoes/${alvo}/lida`, "a", false).expect(403);
    await post(`/v1/notificacoes/nao-e-uuid/lida`, "a").expect(400);
    await post(`/v1/notificacoes/${alvo}/lida`, "a").expect(200);
    await post(`/v1/notificacoes/${alvo}/lida`, "a").expect(200);
    expect((await get("/v1/notificacoes/contagem", "a")).body.naoLidas).toBe(1);
    const naoLidas = (await get("/v1/notificacoes?naoLidas=1", "a")).body.itens;
    expect(naoLidas).toHaveLength(1);
  });

  it("marcar todas como lidas zera a contagem", async () => {
    await post(`/v1/notificacoes/lidas`, "a").expect(200);
    expect((await get("/v1/notificacoes/contagem", "a")).body.naoLidas).toBe(0);
  });
});
