import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import pg from "pg";
import type { INestApplication } from "@nestjs/common";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { DatajudClient, type DatajudResult } from "../src/modules/legal-integrations/datajud.client";
import { DjenClient, type DjenCollection, type DjenCommunication } from "../src/modules/legal-integrations/djen.client";
import { createTestApp } from "./create-app";
import { fixtures, ids, seedSyntheticTenants, SYNTHETIC_PASSWORD } from "./fixtures";

/**
 * Automação "cadastro da OAB → consulta → sugestões de prazo". 100% sintético: PostgreSQL descartável e DJEN/DataJud simulados
 * (nenhuma consulta externa). Prova: o fluxo cria sugestões pelo `ingest` existente; a OAB e o teor nunca ficam em tabela,
 * auditoria ou resposta; nada é confirmado; idempotência; falha fechada; isolamento por capability.
 */
pg.types.setTypeParser(1082, (v: string) => v);
const OAB = "7654321";
const TEXT = "Manifeste-se o autor no prazo de 5 (cinco) dias sobre a contestação. SEGREDO-TEOR-XYZ";
const N = (i: number) => String(i).padStart(20, "0");
const cookieHeader = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc : [sc ?? ""]).map((c) => c.split(";")[0] ?? "").join("; ");
const csrfFrom = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc.join(";") : (sc ?? "")).match(/jcsrf=([^;]+)/)?.[1] ?? "";

const comm = (id: number, proc: number, over: Partial<DjenCommunication> = {}): DjenCommunication => ({
  id, numeroProcesso: N(proc), numeroProcessoMascara: null, dataDisponibilizacao: "2026-02-02", tribunal: "TJDFT", tipoComunicacao: "Intimação", tipoDocumento: "Despacho",
  meio: "D", orgao: null, classe: null, texto: TEXT, link: null, destinatarios: [{ nome: null, polo: "A" }], advogados: [{ nome: null, oab: OAB, uf: "DF" }], raw: null, ...over,
});
const collection = (comunicacoes: DjenCommunication[], over: Partial<DjenCollection> = {}): DjenCollection => ({
  source: "djen", total: comunicacoes.length, totalTruncado: false, coletadas: comunicacoes.length, paginasConsultadas: 1, itensPorPagina: 100, completa: true, motivoParada: "completo",
  proximaPagina: null, falha: null, comunicacoes, paginas: [], ...over,
});
const datajud = (nivelSigilo: number | null, httpStatus = 200): DatajudResult =>
  ({ source: "datajud", query: { numeroProcesso: "x" }, upstream: { httpStatus, failure: httpStatus === 429 ? { code: "RATE_LIMITED", message: "x" } : undefined }, total: nivelSigilo === null ? 0 : 1, processos: nivelSigilo === null ? [] : [{ nivelSigilo }], parcial: null, raw: null }) as unknown as DatajudResult;

describe("automação OAB → prazos", () => {
  let db: ScratchDb;
  let app: INestApplication;
  let owner: pg.Client;
  let appPool: pg.Pool;
  const session: Record<string, { cookie: string; csrf: string }> = {};
  const http = () => request(app.getHttpServer());
  const post = (path: string, who: string, body: unknown = {}) => http().post(path).set("Cookie", session[who]!.cookie).set("x-csrf-token", session[who]!.csrf).send(body as object);
  const get = (path: string, who: string) => http().get(path).set("Cookie", session[who]!.cookie);
  let djen: DjenClient;
  let dj: DatajudClient;
  let runtime: { enabled: boolean };

  async function login(who: string, email: string, _slug: string) {
    const res = await http().post("/v1/auth/entrar").send({ email, password: SYNTHETIC_PASSWORD }).expect(200);
    session[who] = { cookie: cookieHeader(res.headers["set-cookie"]), csrf: csrfFrom(res.headers["set-cookie"]) };
  }
  async function finished(who = "adminA") {
    for (let i = 0; i < 200; i += 1) {
      const r = await get("/v1/prazos/automacao/execucoes", who); if (r.status !== 200) throw new Error(`HTTP ${r.status} ${JSON.stringify(r.body)}`);
      const run = r.body.itens?.[0];
      if (run && run.status !== "RUNNING") return run;
      await new Promise((res) => setTimeout(res, 50));
    }
    throw new Error("execução não terminou");
  }
  /** Primeira janela devolve as comunicações; as demais, vazio. */
  const feed = (coms: DjenCommunication[]) => {
    let call = 0;
    vi.spyOn(djen, "collect").mockImplementation(async () => collection(call++ === 0 ? coms : []));
  };

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    await seedSyntheticTenants(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    appPool = new pg.Pool({ connectionString: db.appUrl, max: 3 });
    await owner.query(`INSERT INTO profile_capabilities (profile_id, capability) VALUES ($1,'representation:manage') ON CONFLICT DO NOTHING`, [ids.adminProfileA]);
    Object.assign(process.env, {
      NODE_ENV: "test",
      DATABASE_URL: db.ownerUrl,
      DATABASE_APP_URL: db.appUrl,
      WORKER_DATABASE_URL: db.workerUrl,
      /* SECRET_SCAN_ALLOW_SYNTHETIC_BEGIN */
      SESSION_SECRET: "test-session-secret-min-32-chars!!",
      DATAJUD_API_KEY: "synthetic-not-a-real-key",
      /* SECRET_SCAN_ALLOW_SYNTHETIC_END */
      COOKIE_SECURE: "false",
      WEB_ORIGIN: "http://127.0.0.1:3000",
      PRAZOS_ENABLED: "true",
      PRAZOS_LINKS_ENABLED: "true",
      LEGAL_LAB_ENABLED: "true",
      PRAZOS_AUTOMATION_ENABLED: "true",
      AUTOMATION_DATAJUD_INTERVAL_MS: "0",
      AUTOMATION_DJEN_PAUSE_MS: "0",
      AUTOMATION_MAX_WINDOWS: "2",
      ADVOCATE_ID_KEYRING: JSON.stringify({ active: "k1", keys: { k1: randomBytes(32).toString("base64") }, revoked: [] }),
    });
    delete process.env.PRAZOS_REVIEW_ENABLED;
    app = await createTestApp();
    djen = app.get(DjenClient);
    dj = app.get(DatajudClient);
    runtime = app.get("AUTOMATION_RUNTIME");
    await login("adminA", fixtures.tenantA.adminEmail, fixtures.tenantA.slug);
    await login("lawyerA", fixtures.tenantA.email, fixtures.tenantA.slug);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await owner?.end();
    await appPool?.end();
    await db?.stop();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    runtime.enabled = true;
  });

  it("falha fechada: flag desligada, sem capability e sem sessão", async () => {
    runtime.enabled = false;
    await post("/v1/prazos/automacao/oab", "adminA", { uf: "DF", numeroOab: OAB }).expect(403);
    runtime.enabled = true;
    await post("/v1/prazos/automacao/oab", "lawyerA", { uf: "DF", numeroOab: OAB }).expect(403);
    await http().get("/v1/prazos/automacao/execucoes").expect(401);
    await post("/v1/prazos/automacao/oab", "adminA", { uf: "DF", numeroOab: OAB, tenantId: ids.tenantB }).expect(403);
    await post("/v1/prazos/automacao/oab", "adminA", { uf: "D", numeroOab: "abc" }).expect(400);
    expect((await owner.query(`SELECT 1 FROM deadline_automation_runs`)).rowCount).toBe(0);
  });

  it("cadastra a OAB, consulta, cria sugestões pendentes e não persiste OAB nem teor", async () => {
    feed([comm(1001, 1), comm(1002, 2), comm(1003, 2, { texto: "Pauta de julgamento.", tipoDocumento: "Pauta" })]);
    const search = vi.spyOn(dj, "searchByNumber").mockResolvedValue(datajud(0));
    const res = await post("/v1/prazos/automacao/oab", "adminA", { uf: "DF", numeroOab: OAB }).expect(202);
    expect(res.body.status).toBe("RUNNING");
    expect(JSON.stringify(res.body)).not.toContain(OAB);
    const run = await finished();
    expect(run.status).toBe("COMPLETED");
    expect(run).toMatchObject({ processosEncontrados: 2, processosAnalisados: 2, publicacoesLidas: 3 });
    expect(run.prazosCriados).toBeGreaterThanOrEqual(2);
    expect(search).toHaveBeenCalledTimes(2);

    expect((await owner.query(`SELECT 1 FROM monitored_advocates WHERE tenant_id=$1 AND status='ACTIVE'`, [ids.tenantA])).rowCount).toBe(1);
    const rows = (await owner.query(`SELECT status, origin FROM process_deadlines WHERE tenant_id=$1`, [ids.tenantA])).rows;
    expect(rows.length).toBeGreaterThanOrEqual(2);
    // Nada é confirmado automaticamente.
    expect(rows.every((r) => ["SUGGESTED", "PENDING_REVIEW"].includes(r.status))).toBe(true);

    const dump = JSON.stringify([
      (await owner.query(`SELECT * FROM process_deadlines`)).rows, (await owner.query(`SELECT * FROM monitored_advocates`)).rows,
      (await owner.query(`SELECT * FROM audit_events`)).rows, (await owner.query(`SELECT * FROM deadline_automation_runs`)).rows,
      (await get("/v1/prazos/automacao/execucoes", "adminA")).body,
    ]);
    expect(dump).not.toContain(OAB);
    expect(dump).not.toContain("SEGREDO-TEOR-XYZ");
    // O número do processo fica só em process_deadlines (sob RLS, como no módulo de prazos); nunca em auditoria, execuções ou respostas.
    const noProcessTable = JSON.stringify([(await owner.query(`SELECT * FROM audit_events`)).rows, (await owner.query(`SELECT * FROM deadline_automation_runs`)).rows, (await get("/v1/prazos/automacao/execucoes", "adminA")).body, res.body]);
    expect(noProcessTable).not.toContain(N(1));
    expect(noProcessTable).not.toContain(N(2));
    expect((await owner.query(`SELECT 1 FROM audit_events WHERE action='deadline.automation.started'`)).rowCount).toBeGreaterThan(0);
  });

  it("reexecução é idempotente: não duplica sugestões nem o advogado", async () => {
    const before = (await owner.query(`SELECT count(*)::int AS n FROM process_deadlines`)).rows[0].n;
    feed([comm(1001, 1), comm(1002, 2), comm(1003, 2, { texto: "Pauta de julgamento.", tipoDocumento: "Pauta" })]);
    vi.spyOn(dj, "searchByNumber").mockResolvedValue(datajud(0));
    await post("/v1/prazos/automacao/oab", "adminA", { uf: "DF", numeroOab: OAB }).expect(202);
    const run = await finished();
    expect(run.status).toBe("COMPLETED");
    expect(run.prazosCriados).toBe(0);
    expect((await owner.query(`SELECT count(*)::int AS n FROM process_deadlines`)).rows[0].n).toBe(before);
    expect((await owner.query(`SELECT count(*)::int AS n FROM monitored_advocates`)).rows[0].n).toBe(1);
  });

  it("recusa uma segunda execução enquanto há uma em andamento", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(djen, "collect").mockImplementation(async () => {
      await gate;
      return collection([]);
    });
    await post("/v1/prazos/automacao/oab", "adminA", { uf: "DF", numeroOab: OAB }).expect(202);
    await post("/v1/prazos/automacao/oab", "adminA", { uf: "DF", numeroOab: OAB }).expect(409);
    release();
    expect((await finished()).status).toBe("COMPLETED");
  });

  it("sigilo: 2 respostas 429 interrompem a consulta (parcial) e o sigilo fica não verificado", async () => {
    feed([comm(2001, 11), comm(2002, 12), comm(2003, 13)]);
    const search = vi.spyOn(dj, "searchByNumber").mockResolvedValue(datajud(null, 429));
    await post("/v1/prazos/automacao/oab", "adminA", { uf: "DF", numeroOab: OAB }).expect(202);
    const run = await finished();
    expect(run.status).toBe("PARTIAL");
    expect(run.codigoDaFalha).toBe("DATAJUD_RATE_LIMITED");
    expect(search).toHaveBeenCalledTimes(2);
    expect(run.sigiloNaoVerificado).toBe(3);
    // Sigilo desconhecido nunca vira sugestão "limpa": fica pendente de conferência.
    const r = await owner.query(`SELECT status FROM process_deadlines WHERE publication_ref IN ('2001','2002','2003')`);
    expect(r.rows.every((x) => x.status === "PENDING_REVIEW")).toBe(true);
  });

  it("guarda o resultado do DataJud já consultado (sigilo e snapshot) sem nova consulta; sigiloso só com metadados (RF09)", async () => {
    feed([comm(3001, 31, { dataDisponibilizacao: "2026-02-05" }), comm(3002, 32)]);
    const processo = (nivelSigilo: number) => ({
      id: null, numeroProcesso: null, tribunal: "TJDFT", grau: "G1", classe: "Procedimento Comum Cível", assuntos: ["Dano Material"], orgaoJulgador: "Vara Sintética",
      dataAjuizamento: null, nivelSigilo, sistema: null, formato: null, dataHoraUltimaAtualizacao: "2026-02-04T10:00:00", camposAusentes: [], classeCodigo: null, assuntosDetalhe: [],
      orgaoJulgadorCodigo: null, orgaoJulgadorCodigoMunicipioIBGE: null, timestamp: null,
      movimentos: [{ data: "2026-02-03T10:00:00", codigo: 11, descricao: "Decisão SINTETICA", complementos: [], orgaoJulgador: null }],
    });
    const search = vi.spyOn(dj, "searchByNumber").mockImplementation(async (n: string) =>
      ({ source: "datajud", query: { numeroProcesso: n }, upstream: { httpStatus: 200 }, total: 1, processos: [processo(n === N(31) ? 0 : 1)], parcial: null, raw: null }) as unknown as DatajudResult,
    );
    await post("/v1/prazos/automacao/oab", "adminA", { uf: "DF", numeroOab: OAB }).expect(202);
    expect((await finished()).status).toBe("COMPLETED");
    expect(search).toHaveBeenCalledTimes(2);
    const rows = (
      await owner.query(`SELECT process_number, sigilo_level, datajud_quality, movement_count, snapshot, to_char(last_publication_at,'YYYY-MM-DD') AS pub FROM tracked_processes WHERE tenant_id=$1 AND process_number IN ($2,$3) ORDER BY process_number`, [ids.tenantA, N(31), N(32)])
    ).rows;
    expect(rows.map((r) => [r.sigilo_level, r.datajud_quality, r.movement_count, r.pub])).toEqual([
      [0, "CONCLUSIVE", 1, "2026-02-05"],
      [1, "CONCLUSIVE", 0, "2026-02-02"],
    ]);
    expect(rows[0].snapshot[0].movimentos[0].descricao).toBe("Decisão SINTETICA");
    // Sigiloso: sem classe, assuntos, órgão nem movimentos.
    expect(rows[1].snapshot[0]).toMatchObject({ classe: null, assuntos: [], orgaoJulgador: null, movimentos: [], restritoPorSigilo: true });
    // O app não grava direto na tabela: só pela função (que pega o escritório da sessão).
    const app = await appPool.connect();
    try {
      await expect(app.query(`INSERT INTO tracked_processes (tenant_id, process_number) VALUES ($1,'999')`, [ids.tenantA])).rejects.toThrow(/permission denied/);
      await expect(app.query(`SELECT app_private.remember_datajud_result('999','REPLACE',NULL,true,NULL)`)).rejects.toThrow(/tenant_ausente/);
    } finally {
      app.release();
    }
  });

  it("resposta incompleta do DataJud não grava nada nem rebaixa o que já existe", async () => {
    feed([comm(3003, 31)]);
    vi.spyOn(dj, "searchByNumber").mockResolvedValue(datajud(null, 429));
    await post("/v1/prazos/automacao/oab", "adminA", { uf: "DF", numeroOab: OAB }).expect(202);
    await finished();
    const r = (await owner.query(`SELECT sigilo_level, datajud_quality, movement_count FROM tracked_processes WHERE tenant_id=$1 AND process_number=$2`, [ids.tenantA, N(31)])).rows[0];
    expect(r).toEqual({ sigilo_level: 0, datajud_quality: "CONCLUSIVE", movement_count: 1 });
  });

  it("falha do DJEN na primeira janela encerra como FAILED sem criar nada", async () => {
    vi.spyOn(djen, "collect").mockResolvedValue(collection([], { falha: { code: "UNAVAILABLE", message: "x" }, completa: false, motivoParada: "falha" }));
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
    const before = (await owner.query(`SELECT count(*)::int AS n FROM process_deadlines`)).rows[0].n;
    await post("/v1/prazos/automacao/oab", "adminA", { uf: "DF", numeroOab: OAB }).expect(202);
    const run = await finished();
    expect(run.status).toBe("FAILED");
    expect(run.codigoDaFalha).toBe("DJEN_UNAVAILABLE");
    const warn = logs.map((l) => JSON.parse(l) as Record<string, unknown>).find((e) => e.message === "deadline_automation.unsuccessful");
    expect(warn).toMatchObject({ level: "warn", runId: run.id, status: "FAILED", failureCode: "DJEN_UNAVAILABLE" });
    expect(JSON.stringify(warn)).not.toContain(OAB);
    expect((await owner.query(`SELECT count(*)::int AS n FROM process_deadlines`)).rows[0].n).toBe(before);
  });

  it("execução RUNNING sem processo vivo é reportada como INTERRUPTED e libera o escritório", async () => {
    await owner.query(`INSERT INTO deadline_automation_runs (tenant_id, requested_by, uf) VALUES ($1,$2,'DF')`, [ids.tenantA, ids.adminA]);
    const list = await get("/v1/prazos/automacao/execucoes", "adminA").expect(200);
    expect(list.body.itens[0].status).toBe("INTERRUPTED");
    vi.spyOn(djen, "collect").mockResolvedValue(collection([]));
    await post("/v1/prazos/automacao/oab", "adminA", { uf: "DF", numeroOab: OAB }).expect(202);
    await finished();
  });
});
