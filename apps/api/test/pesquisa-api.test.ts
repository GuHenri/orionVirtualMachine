import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pg from "pg";
import type { INestApplication } from "@nestjs/common";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { searchTerms } from "../src/modules/platform/search/search.service";
import { createTestApp } from "./create-app";
import { fixtures, ids, seedSyntheticTenants, SYNTHETIC_PASSWORD } from "./fixtures";

/** Pesquisa em processos: isolamento por tenant, sigilo (RF09) e permissões. 100% sintético. */
const N = (i: number) => String(i).padStart(20, "0");
const cookieHeader = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc : [sc ?? ""]).map((c) => c.split(";")[0] ?? "").join("; ");
const snapshot = (orgao: string) =>
  JSON.stringify([{ grau: "G1", classe: "Procedimento Comum Cível", assuntos: ["Dano Material"], orgaoJulgador: orgao, movimentos: [{ data: "2026-09-01T10:00:00", codigo: 51, descricao: "Conclusos para decisão", complementos: [] }] }]);

describe("API de pesquisa em processos", () => {
  let db: ScratchDb;
  let app: INestApplication;
  let owner: pg.Client;
  const session: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const search = (q: string, who = "a") => http().get(`/v1/pesquisa?q=${encodeURIComponent(q)}`).set("Cookie", session[who]!);

  async function login(who: string, email: string) {
    const res = await http().post("/v1/auth/entrar").send({ email, password: SYNTHETIC_PASSWORD }).expect(200);
    session[who] = cookieHeader(res.headers["set-cookie"]);
  }

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    await seedSyntheticTenants(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    await owner.query(
      `INSERT INTO tracked_processes (tenant_id, process_number, sigilo_level, datajud_quality, snapshot, movement_count)
       VALUES ($1,$2,0,'CONCLUSIVE',$4,1), ($1,$3,2,'CONCLUSIVE',$5,1)`,
      [ids.tenantA, N(1), N(2), snapshot("Vara Sintética Aberta"), snapshot("Vara Sintética Reservada")],
    );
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
      AI_ANALYSIS_ENABLED: "true",
    });
    app = await createTestApp();
    await login("a", fixtures.tenantA.email);
    await login("b", fixtures.tenantB.email);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await owner?.end();
    await db?.stop();
  });

  it("normaliza termos: sem acento e número CNJ só com dígitos", () => {
    expect(searchTerms("  Decisão 0000001-23.2026 a ")).toEqual(["decisao", "0000001232026"]);
  });

  it("sem sessão: 401; termo curto: 400; tenant alegado: 403", async () => {
    await http().get("/v1/pesquisa?q=vara").expect(401);
    await search("a").expect(400);
    await http().get(`/v1/pesquisa?q=vara&tenantId=${ids.tenantB}`).set("Cookie", session.a!).expect(403);
  });

  it("acha por movimentação e órgão sem depender de acento; todos os termos precisam casar", async () => {
    const r = (await search("DECISAO aberta").expect(200)).body;
    expect(r.itens).toHaveLength(1);
    expect(r.itens[0]).toMatchObject({ numeroProcesso: N(1), sigilo: "PUBLICO", classe: "Procedimento Comum Cível" });
    expect(r.itens[0].correspondencias.map((c: { campo: string }) => c.campo)).toEqual(["ORGAO", "MOVIMENTACAO"]);
    expect((await search("aberta inexistente").expect(200)).body.itens).toEqual([]);
  });

  it("RF09: texto de processo sigiloso não é pesquisável; pelo número aparece sem classe nem órgão", async () => {
    expect((await search("reservada").expect(200)).body.itens).toEqual([]);
    const r = (await search(N(2)).expect(200)).body;
    expect(r.itens).toEqual([expect.objectContaining({ numeroProcesso: N(2), sigilo: "SEGREDO_DE_JUSTICA", classe: null, orgaoJulgador: null })]);
    expect(JSON.stringify(r)).not.toMatch(/Reservada|Conclusos/);
  });

  it("outro escritório não encontra os processos", async () => {
    expect((await search("vara", "b").expect(200)).body.itens).toEqual([]);
    expect((await search(N(1), "b").expect(200)).body.itens).toEqual([]);
  });

  it("curingas do LIKE são literais", async () => {
    expect((await search("%%").expect(200)).body.itens).toEqual([]);
    expect((await search("__").expect(200)).body.itens).toEqual([]);
  });
});
