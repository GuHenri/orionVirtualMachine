import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import request from "supertest";
import pg from "pg";
import type { INestApplication } from "@nestjs/common";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { loadAdvocateKeyring } from "../src/modules/deadlines/advocate-identity";
import { DatajudClient, type DatajudResult } from "../src/modules/legal-integrations/datajud.client";
import { DjenClient, type DjenCollection, type DjenCommunication } from "../src/modules/legal-integrations/djen.client";
import { OabVault } from "../src/modules/platform/auth/oab-vault";
import type { MonitoringRuntimeConfig } from "../src/modules/deadlines-automation/monitoring.config";
import { ProcessMonitoringService } from "../src/modules/deadlines-automation/monitoring.service";
import { processOnce } from "../../worker/src/outbox";
import { createTestApp } from "./create-app";
import { fixtures, ids, seedSyntheticTenants, SYNTHETIC_PASSWORD } from "./fixtures";

/**
 * Monitoramento contínuo (DJEN a cada 15 min, DataJud a cada 6 h, gatilho DJEN → DataJud). 100% sintético: PostgreSQL descartável e
 * DJEN/DataJud simulados (nenhuma consulta externa). O "tempo" é controlado passando o relógio às rodadas.
 */
pg.types.setTypeParser(1082, (v: string) => v);
const OAB = "7654321";
const TEXT = "Manifeste-se o autor no prazo de 5 (cinco) dias sobre a contestação. SEGREDO-TEOR-XYZ";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const N = (i: number) => String(i).padStart(20, "0");
const cookieHeader = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc : [sc ?? ""]).map((c) => c.split(";")[0] ?? "").join("; ");
const csrfFrom = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc.join(";") : (sc ?? "")).match(/jcsrf=([^;]+)/)?.[1] ?? "";

const comm = (id: number, proc: number, over: Partial<DjenCommunication> = {}): DjenCommunication => ({
  id, numeroProcesso: N(proc), numeroProcessoMascara: null, dataDisponibilizacao: "2026-12-01", tribunal: "TJDFT", tipoComunicacao: "Intimação", tipoDocumento: "Despacho",
  meio: "D", orgao: null, classe: null, texto: TEXT, link: null, destinatarios: [{ nome: null, polo: "A" }], advogados: [{ nome: null, oab: OAB, uf: "DF" }], raw: null, ...over,
});
const collection = (comunicacoes: DjenCommunication[], over: Partial<DjenCollection> = {}): DjenCollection => ({
  source: "djen", total: comunicacoes.length, totalTruncado: false, coletadas: comunicacoes.length, paginasConsultadas: 1, itensPorPagina: 100, completa: true, motivoParada: "completo",
  proximaPagina: null, falha: null, comunicacoes, paginas: [], ...over,
});
const datajud = (nivelSigilo: number | null, httpStatus = 200): DatajudResult =>
  ({ source: "datajud", query: { numeroProcesso: "x" }, upstream: { httpStatus, failure: httpStatus === 429 ? { code: "RATE_LIMITED", message: "x" } : undefined }, total: nivelSigilo === null ? 0 : 1, processos: nivelSigilo === null ? [] : [{ nivelSigilo }], parcial: null, raw: null }) as unknown as DatajudResult;

describe("monitoramento contínuo de processos", () => {
  let db: ScratchDb;
  let app: INestApplication;
  let owner: pg.Client;
  let appPool: pg.Pool;
  let svc: ProcessMonitoringService;
  let djen: DjenClient;
  let dj: DatajudClient;
  let cfg: MonitoringRuntimeConfig;
  const session: Record<string, { cookie: string; csrf: string }> = {};
  const http = () => request(app.getHttpServer());
  const post = (path: string, who: string, body: unknown = {}) => http().post(path).set("Cookie", session[who]!.cookie).set("x-csrf-token", session[who]!.csrf).send(body as object);
  const get = (path: string, who: string) => http().get(path).set("Cookie", session[who]!.cookie);
  let feed: DjenCommunication[] = [];
  let collectSpy: MockInstance<DjenClient["collect"]>;
  let searchSpy: MockInstance<DatajudClient["searchByNumber"]>;
  const later = (ms: number) => new Date(Date.now() + ms);
  const row = async () => (await owner.query(`SELECT * FROM process_monitoring WHERE tenant_id=$1`, [ids.tenantA])).rows[0];
  const notes = async () => (await owner.query(`SELECT * FROM process_notifications WHERE tenant_id=$1 ORDER BY created_at, publication_ref`, [ids.tenantA])).rows;
  const deadlines = async () => (await owner.query(`SELECT count(*)::int AS n FROM process_deadlines WHERE tenant_id=$1`, [ids.tenantA])).rows[0].n as number;

  /** Rearma os simulados a cada teste: DJEN devolve `feed`; DataJud devolve sigilo público. */
  function arm(sigilo: number | null = 0, status = 200) {
    collectSpy = vi.spyOn(djen, "collect").mockImplementation(async () => collection(feed));
    searchSpy = vi.spyOn(dj, "searchByNumber").mockResolvedValue(datajud(sigilo, status));
  }

  const grant = (profileId: string) => owner.query(`INSERT INTO profile_capabilities (profile_id, capability) VALUES ($1,'representation:manage') ON CONFLICT DO NOTHING`, [profileId]);

  const grantConfirm = (profileId: string) => owner.query(`INSERT INTO profile_capabilities (profile_id, capability) VALUES ($1,'deadline:confirm') ON CONFLICT DO NOTHING`, [profileId]);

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
    appPool = new pg.Pool({ connectionString: db.appUrl, max: 3 });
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
      PROCESS_MONITORING_ENABLED: "true",
      MONITOR_TICK_SECONDS: "600",
      AUTOMATION_DATAJUD_INTERVAL_MS: "0",
      AUTOMATION_DJEN_PAUSE_MS: "0",
      ADVOCATE_ID_KEYRING: JSON.stringify({ active: "k1", keys: { k1: randomBytes(32).toString("base64") }, revoked: [] }),
    });
    delete process.env.PRAZOS_REVIEW_ENABLED;
    app = await createTestApp();
    svc = app.get(ProcessMonitoringService);
    djen = app.get(DjenClient);
    dj = app.get(DatajudClient);
    cfg = app.get("MONITORING_RUNTIME");
    await login("adminA", fixtures.tenantA.adminEmail, fixtures.tenantA.slug);
    await login("lawyerA", fixtures.tenantA.email, fixtures.tenantA.slug);
    // Conta com inscrição OAB ativa (e-mail confirmado + cifra), como a deixa o cadastro. A cifra usa o mesmo chaveiro do app.
    const vault = new OabVault(loadAdvocateKeyring(process.env).keyring!);
    const sealed = vault.seal(OAB);
    // A identidade global do admin já existe (login por /auth/entrar): só confirma o e-mail e cadastra a inscrição, como o cadastro faz.
    const identity = (await owner.query(`SELECT identity_id FROM users WHERE id=$1`, [ids.adminA])).rows[0].identity_id as string;
    await owner.query(`UPDATE identities SET email_verified_at = now(), onboarding_required = false WHERE id=$1`, [identity]);
    await owner.query(
      `INSERT INTO oab_claims (identity_id, tenant_id, user_id, uf, global_hmac, key_id, oab_hint, oab_ciphertext, name_source, status) VALUES ($1,$2,$3,'DF',$4,$5,'321',$6,'NONE','PENDING_IDENTITY_VERIFICATION')`,
      [identity, ids.tenantA, ids.adminA, vault.globalHmac("DF", OAB), sealed.keyId, sealed.cipher],
    );
    await grant(ids.adminProfileA);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await owner?.end();
    await appPool?.end();
    await db?.stop();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    cfg.enabled = true;
    cfg.autoEnable = false;
    feed = [];
    arm();
  });

  it("exige representation:manage em todas as rotas (perfil restrito não monitora OAB alheia); a negação é auditada", async () => {
    for (const path of ["estado", "avisos"]) await get(`/v1/prazos/monitoramento/${path}`, "lawyerA").expect(403);
    for (const path of ["ativar", "desativar", "atualizar", "avisos/lidos"]) await post(`/v1/prazos/monitoramento/${path}`, "lawyerA").expect(403);
    expect((await owner.query(`SELECT 1 FROM process_monitoring`)).rowCount).toBe(0);
    expect((await owner.query(`SELECT 1 FROM audit_events WHERE action='authorization.denied' AND entity='process_monitoring'`)).rowCount).toBe(6);
    expect(collectSpy).not.toHaveBeenCalled();
    await grant(ids.profileA); // os testes seguintes usam o advogado com a capability e sem OAB
  });

  it("falha fechada: flag desligada, sem sessão, sem CSRF e conta sem OAB ativa", async () => {
    cfg.enabled = false;
    await post("/v1/prazos/monitoramento/ativar", "adminA").expect(403);
    expect((await get("/v1/prazos/monitoramento/estado", "adminA").expect(200)).body).toMatchObject({ disponivel: false, ativo: false });
    cfg.enabled = true;
    await http().get("/v1/prazos/monitoramento/estado").expect(401);
    await http().post("/v1/prazos/monitoramento/ativar").set("Cookie", session.adminA!.cookie).expect(403);
    const noOab = await post("/v1/prazos/monitoramento/ativar", "lawyerA").expect(403);
    expect(noOab.body.code).toBe("NO_ACTIVE_OAB");
    expect((await owner.query(`SELECT 1 FROM process_monitoring`)).rowCount).toBe(0);
    expect(collectSpy).not.toHaveBeenCalled();
  });

  it("ligar faz a primeira varredura na hora, como LINHA DE BASE: ingere e registra, mas não avisa", async () => {
    feed = [comm(1001, 1), comm(1002, 2)];
    const res = await post("/v1/prazos/monitoramento/ativar", "adminA").expect(200);
    expect(res.body).toMatchObject({ disponivel: true, ativo: true, intervalos: { djenMinutos: 15, datajudMinutos: 360 } });
    await svc.idle();

    expect(collectSpy).toHaveBeenCalledTimes(1);
    const win = collectSpy.mock.calls[0]![0] as { numeroOab: string; ufOab: string; dataInicio: string; dataFim: string };
    expect(win).toMatchObject({ numeroOab: OAB, ufOab: "DF" });
    expect(Date.parse(win.dataFim) - Date.parse(win.dataInicio)).toBe(6 * DAY); // linha de base de 7 dias
    expect(await deadlines()).toBeGreaterThanOrEqual(2);
    const n = await notes();
    expect(n).toHaveLength(2);
    expect(n.every((x) => x.read_at !== null)).toBe(true);
    expect((await get("/v1/prazos/monitoramento/estado", "adminA")).body).toMatchObject({ ativo: true, naoLidas: 0, processosMonitorados: 2 });
    const r = await row();
    expect(r.djen_last_ok_at).not.toBeNull();
    expect(r.djen_status).toBe("OK");
    expect((await owner.query(`SELECT count(*)::int AS n FROM monitored_processes WHERE datajud_priority`)).rows[0].n).toBe(0);
  });

  it("a OAB e o teor nunca ficam em tabela, auditoria ou resposta", async () => {
    const dump = JSON.stringify([
      (await owner.query(`SELECT * FROM process_monitoring`)).rows, (await owner.query(`SELECT * FROM monitored_processes`)).rows,
      (await owner.query(`SELECT * FROM process_notifications`)).rows, (await owner.query(`SELECT * FROM audit_events`)).rows,
      (await get("/v1/prazos/monitoramento/estado", "adminA")).body, (await get("/v1/prazos/monitoramento/avisos", "adminA")).body,
    ]);
    expect(dump).not.toContain(OAB);
    expect(dump).not.toContain("SEGREDO-TEOR-XYZ");
    const actions = (await owner.query(`SELECT action FROM audit_events WHERE action LIKE 'process_monitoring.%'`)).rows.map((x) => x.action);
    expect(actions).toContain("process_monitoring.enabled");
  });

  it("antes dos 15 min nada é consultado; ao vencer, só a publicação NOVA avisa e pede a atualização antecipada do DataJud", async () => {
    feed = [comm(1001, 1), comm(1002, 2)];
    await svc.runDjenCycle(later(5 * MIN));
    expect(collectSpy).not.toHaveBeenCalled();

    feed = [comm(1001, 1), comm(1002, 2), comm(2001, 3)];
    await svc.runDjenCycle(later(16 * MIN));
    expect(collectSpy).toHaveBeenCalledTimes(1);
    const avisos = (await get("/v1/prazos/monitoramento/avisos", "adminA")).body.itens as { processo: string; disponibilizadaEm: string }[];
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ processo: N(3), disponibilizadaEm: "2026-12-01" });
    expect(JSON.stringify(avisos)).not.toContain("SEGREDO");

    // Gatilho DJEN → DataJud: o aviso já está gravado; a atualização antecipada daquele processo corre depois, sem esperar as 6 h.
    await svc.idle();
    expect(searchSpy).toHaveBeenCalledWith(N(3));
    const p = (await owner.query(`SELECT datajud_priority, datajud_checked_at, confidentiality FROM monitored_processes WHERE process_number=$1`, [N(3)])).rows[0];
    expect(p).toMatchObject({ datajud_priority: false, confidentiality: "PUBLIC" });
    expect(p.datajud_checked_at).not.toBeNull();
    // Só o processo com publicação nova foi atualizado antes do prazo (os da linha de base esperam o ciclo de 6 h).
    expect(searchSpy.mock.calls.filter((c) => c[0] !== N(3))).toHaveLength(0);
  });

  it("sem duplicação: repetir a rodada, com sobreposição de janela, não duplica aviso nem prazo", async () => {
    feed = [comm(1001, 1), comm(1002, 2), comm(2001, 3)];
    const before = { prazos: await deadlines(), avisos: (await notes()).length };
    await svc.runDjenCycle(later(40 * MIN));
    await svc.runDjenCycle(later(70 * MIN));
    expect(await deadlines()).toBe(before.prazos);
    expect((await notes()).length).toBe(before.avisos);
    expect((await get("/v1/prazos/monitoramento/estado", "adminA")).body.naoLidas).toBe(1);
  });

  it("DataJud só reconsulta os processos depois de 6 h", async () => {
    await svc.runDatajudCycle(later(1 * HOUR));
    expect(searchSpy).not.toHaveBeenCalled();
    await svc.runDatajudCycle(later(7 * HOUR));
    const asked = searchSpy.mock.calls.map((c) => c[0] as string);
    expect(asked.length).toBeGreaterThanOrEqual(1);
    expect(asked.length).toBeLessThanOrEqual(cfg.datajudBatch); // uma rodada respeita o lote
    expect(new Set(asked).size).toBe(asked.length); // nenhum processo consultado duas vezes
    expect(asked.every((n) => [N(1), N(2), N(3)].includes(n))).toBe(true);
  });

  it("não há duas rodadas simultâneas: chamadas concorrentes compartilham a mesma consulta", async () => {
    const a = svc.runDjenCycle(later(2 * DAY));
    const b = svc.runDjenCycle(later(2 * DAY));
    await Promise.all([a, b]);
    expect(collectSpy).toHaveBeenCalledTimes(1);
  });

  it("reserva entre instâncias: com uma consulta reservada por outra instância, esta não consulta", async () => {
    await owner.query(`UPDATE process_monitoring SET djen_claimed_until=$2, djen_last_run_at=NULL WHERE tenant_id=$1`, [ids.tenantA, later(5 * MIN)]);
    await svc.runDjenCycle(later(1 * MIN));
    expect(collectSpy).not.toHaveBeenCalled();
    await owner.query(`UPDATE process_monitoring SET djen_claimed_until=NULL, djen_last_run_at=$2 WHERE tenant_id=$1`, [ids.tenantA, new Date()]);
  });

  it("recupera o atraso: com o sistema desligado por dias, a janela cobre o período parado e avisa o que perdeu", async () => {
    const parado = new Date(Date.now() - 5 * DAY);
    await owner.query(`UPDATE process_monitoring SET djen_last_run_at=$2, djen_last_ok_at=$2, djen_claimed_until=NULL WHERE tenant_id=$1`, [ids.tenantA, parado]);
    feed = [comm(3001, 4, { dataDisponibilizacao: "2026-11-30" })];
    await svc.runDjenCycle(new Date());
    expect(collectSpy).toHaveBeenCalledTimes(1);
    const w = collectSpy.mock.calls[0]![0] as { dataInicio: string; dataFim: string };
    expect(Date.parse(w.dataFim) - Date.parse(w.dataInicio)).toBeGreaterThanOrEqual(6 * DAY); // 5 dias parado + 2 de sobreposição
    expect((await notes()).some((x) => x.publication_ref === "3001" && x.read_at === null)).toBe(true);
  });

  it("falha do DJEN não avança a varredura e não martela a fonte", async () => {
    await svc.idle();
    const okBefore = (await row()).djen_last_ok_at as Date;
    collectSpy.mockImplementation(async () => collection([], { falha: { code: "NETWORK", message: "x" } as never, completa: false }));
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
    await svc.runDjenCycle(later(1 * DAY));
    logSpy.mockRestore();
    const r = await row();
    expect(r.djen_status).toBe("DJEN_UNAVAILABLE");
    // Indisponibilidade observável (relay/PC desligado) e sanitizada: só estado e código, sem OAB nem tenant.
    const warn = logs.map((l) => JSON.parse(l) as Record<string, unknown>).find((e) => e.message === "process_monitoring.djen_unavailable");
    expect(warn).toMatchObject({ level: "warn", status: "DJEN_UNAVAILABLE", code: "NETWORK" });
    const allowed = new Set(["code", "correlationId", "level", "message", "status", "time"]);
    expect(Object.keys(warn!).filter((k) => !allowed.has(k))).toEqual([]);
    expect(r.djen_last_ok_at.getTime()).toBe(okBefore.getTime());
    expect(r.djen_claimed_until).toBeNull();
    const calls = collectSpy.mock.calls.length;
    await svc.runDjenCycle(later(1 * DAY + MIN)); // a tentativa conta: só vence de novo após o intervalo
    expect(collectSpy.mock.calls.length).toBe(calls);
  });

  it("limite de taxa do DataJud (429): para, não marca como consultado e descansa", async () => {
    await owner.query(`UPDATE monitored_processes SET datajud_checked_at=NULL, datajud_priority=false, datajud_claimed_until=NULL`);
    searchSpy.mockResolvedValue(datajud(null, 429));
    await svc.runDatajudCycle(later(1 * MIN));
    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect((await row()).datajud_status).toBe("DATAJUD_RATE_LIMITED");
    expect((await owner.query(`SELECT count(*)::int AS n FROM monitored_processes WHERE datajud_checked_at IS NOT NULL`)).rows[0].n).toBe(0);
    await svc.runDatajudCycle(later(2 * MIN));
    expect(searchSpy).toHaveBeenCalledTimes(1); // em descanso
  });

  it("atualização manual: dispara na hora e no máximo uma por minuto", async () => {
    await owner.query(`UPDATE process_monitoring SET djen_last_run_at=now() - interval '5 minutes' WHERE tenant_id=$1`, [ids.tenantA]);
    expect((await post("/v1/prazos/monitoramento/atualizar", "adminA").expect(202)).body).toEqual({ iniciada: true });
    await svc.idle();
    expect(collectSpy).toHaveBeenCalledTimes(1);
    expect((await post("/v1/prazos/monitoramento/atualizar", "adminA").expect(202)).body).toEqual({ iniciada: false });
  });

  it("marcar avisos como lidos, e cada usuário só vê os próprios", async () => {
    expect((await get("/v1/prazos/monitoramento/avisos", "lawyerA")).body.itens).toHaveLength(0);
    const lidos = await post("/v1/prazos/monitoramento/avisos/lidos", "adminA", {}).expect(200);
    expect(lidos.body.atualizadas).toBeGreaterThanOrEqual(1);
    expect((await get("/v1/prazos/monitoramento/avisos", "adminA")).body.itens).toHaveLength(0);
    await post("/v1/prazos/monitoramento/avisos/lidos", "adminA", { ids: ["x"] }).expect(400);
  });

  it("isolamento por escritório (RLS): outro escritório não enxerga o monitoramento nem os avisos", async () => {
    for (const t of ["process_monitoring", "monitored_processes", "process_notifications"]) {
      const c = await appPool.connect();
      try {
        await c.query("BEGIN");
        await c.query("SELECT set_config('app.tenant_id', $1, true)", [ids.tenantB]);
        expect((await c.query(`SELECT 1 FROM ${t}`)).rowCount).toBe(0);
        await c.query("ROLLBACK");
      } finally {
        c.release();
      }
    }
    // Sem tenant e sem o escopo do monitor, nada é visível.
    expect((await appPool.query(`SELECT 1 FROM process_monitoring`)).rowCount).toBe(0);
  });

  it("desligar para o monitoramento; religar recupera o período em que ficou desligado", async () => {
    await svc.idle();
    expect((await post("/v1/prazos/monitoramento/desativar", "adminA").expect(200)).body.ativo).toBe(false);
    collectSpy.mockClear();
    await svc.runDjenCycle(later(3 * DAY));
    expect(collectSpy).not.toHaveBeenCalled();

    await owner.query(`UPDATE process_monitoring SET djen_last_ok_at=$2 WHERE tenant_id=$1`, [ids.tenantA, new Date(Date.now() - 3 * DAY)]);
    await post("/v1/prazos/monitoramento/ativar", "adminA").expect(200);
    await svc.idle();
    expect(collectSpy).toHaveBeenCalledTimes(1);
    const w = collectSpy.mock.calls[0]![0] as { dataInicio: string; dataFim: string };
    expect(Date.parse(w.dataFim) - Date.parse(w.dataInicio)).toBeGreaterThanOrEqual(4 * DAY);
    const actions = (await owner.query(`SELECT action FROM audit_events WHERE action LIKE 'process_monitoring.%'`)).rows.map((x) => x.action);
    expect(actions).toEqual(expect.arrayContaining(["process_monitoring.enabled", "process_monitoring.disabled"]));
  });

  it("ativação automática: desligada não cria nada; ligada ativa ao abrir o estado, uma única vez e auditada", async () => {
    await svc.idle();
    await owner.query(`DELETE FROM process_monitoring`);
    expect((await get("/v1/prazos/monitoramento/estado", "adminA").expect(200)).body.ativo).toBe(false);
    expect(await row()).toBeUndefined();

    cfg.autoEnable = true;
    // Conta sem inscrição OAB: o estado responde normalmente e nada é ativado.
    expect((await get("/v1/prazos/monitoramento/estado", "lawyerA").expect(200)).body.ativo).toBe(false);
    expect(await row()).toBeUndefined();

    const both = await Promise.all([get("/v1/prazos/monitoramento/estado", "adminA"), get("/v1/prazos/monitoramento/estado", "adminA")]);
    expect(both.map((r) => r.body.ativo)).toEqual([true, true]);
    await svc.idle();
    expect(collectSpy).toHaveBeenCalled();
    expect((await owner.query(`SELECT 1 FROM audit_events WHERE action='process_monitoring.enabled' AND metadata->>'automatico'='true'`)).rowCount).toBe(1);
  });

  it("ativação automática respeita quem pausou: não religa sozinho", async () => {
    cfg.autoEnable = true;
    await post("/v1/prazos/monitoramento/desativar", "adminA").expect(200);
    expect((await get("/v1/prazos/monitoramento/estado", "adminA").expect(200)).body.ativo).toBe(false);
    cfg.autoEnable = false;
    await post("/v1/prazos/monitoramento/ativar", "adminA").expect(200);
    await svc.idle();
  });

  const events = async (type: string) => (await owner.query(`SELECT payload FROM outbox_events WHERE tenant_id=$1 AND event_type=$2 ORDER BY created_at`, [ids.tenantA, type])).rows.map((x) => x.payload as Record<string, unknown>);

  it("publicação nova vai para a central de notificações, sem teor nem OAB e sem número de processo não verificado", async () => {
    await svc.idle();
    const before = (await events("publication.new")).length;
    feed = [comm(1001, 1), comm(5001, 9)];
    await svc.runDjenCycle(later(10 * DAY));
    await svc.idle();
    const novos = (await events("publication.new")).slice(before);
    expect(novos).toHaveLength(1); // a já conhecida não repete
    expect(novos[0]).toEqual({ deadlineId: null, level: null, dueDate: null, processRef: null, audienceUserIds: [ids.adminA] });

    await grantConfirm(ids.adminProfileA);
    const worker = new pg.Pool({ connectionString: db.workerUrl, max: 1 });
    try {
      for (let i = 0; i < 20; i += 1) if ((await processOnce(worker, "teste", { limit: 100 })) === 0) break;
    } finally {
      await worker.end();
    }
    const caixa = (await get("/v1/notificacoes", "adminA").expect(200)).body.itens as { tipo: string; titulo: string; processo: string | null }[];
    expect(caixa.find((x) => x.tipo === "publication.new")).toMatchObject({ titulo: "Nova publicação no DJEN", processo: null });
  });

  it("prazo perto do vencimento avisa uma vez por faixa: 3 dias, 48 h, no dia e vencido; vencido antigo não avisa", async () => {
    await svc.idle();
    const d = (await owner.query(`SELECT id, COALESCE(due_date, suggested_due_date)::text AS venc FROM process_deadlines WHERE tenant_id=$1 AND COALESCE(due_date, suggested_due_date) IS NOT NULL ORDER BY created_at LIMIT 1`, [ids.tenantA])).rows[0] as { id: string; venc: string };
    await owner.query(`DELETE FROM notifications WHERE kind IN ('deadline.due_soon','deadline.due_today','deadline.overdue')`);
    const mine = async () => (await owner.query(`SELECT event_type, payload->>'level' AS level FROM outbox_events WHERE payload->>'deadlineId'=$1 AND event_type <> 'deadline.review_required' ORDER BY created_at`, [d.id])).rows;
    const base = (await mine()).length;
    const at = (offset: number) => new Date(Date.parse(`${d.venc}T15:00:00Z`) + offset * DAY);
    for (const offset of [-10, -3, -3, -2, -1, 0, 0, 1, 2]) await svc.runAlertsCycle(at(offset));
    expect((await mine()).slice(base)).toEqual([
      { event_type: "deadline.due_soon", level: "ATE_3_DIAS" },
      { event_type: "deadline.due_soon", level: "ATE_48H" },
      { event_type: "deadline.due_today", level: "VENCE_HOJE" },
      { event_type: "deadline.overdue", level: "VENCIDO" },
    ]);
    const antes = (await mine()).length;
    await owner.query(`DELETE FROM outbox_effects WHERE outbox_id IN (SELECT id FROM outbox_events WHERE event_type='deadline.overdue')`);
    await svc.runAlertsCycle(at(30));
    expect((await mine()).length).toBe(antes);
  });

  it("inscrição revogada: o monitoramento para sozinho (falha fechada) e não consulta mais", async () => {
    await svc.idle();
    await owner.query(`UPDATE oab_claims SET status='REVOKED', oab_ciphertext=NULL WHERE tenant_id=$1`, [ids.tenantA]);
    await owner.query(`UPDATE process_monitoring SET djen_last_run_at=NULL WHERE tenant_id=$1`, [ids.tenantA]);
    collectSpy.mockClear();
    await svc.runDjenCycle(new Date());
    expect(collectSpy).not.toHaveBeenCalled();
    const r = await row();
    expect(r).toMatchObject({ enabled: false, djen_status: "OAB_UNAVAILABLE" });
    expect((await owner.query(`SELECT 1 FROM audit_events WHERE action='process_monitoring.stopped'`)).rowCount).toBe(1);
  });
});
