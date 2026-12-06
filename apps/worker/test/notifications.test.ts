import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { hash } from "bcryptjs";
import { PROFILE_CAPABILITIES } from "@juridico-ia/contracts";
import { defaultTjdftCalendar, type PublicationInput } from "@juridico-ia/domain";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../../api/src/database/migrator";
import { DeadlinesService } from "../../api/src/modules/deadlines/deadlines.service";
import { ids, seedSyntheticTenants, SYNTHETIC_PASSWORD } from "../../api/test/fixtures";
import { processOnce } from "../src/outbox";

/**
 * Central de notificações (A1, ADR 017): ingestão de prazo → evento no outbox → worker distribui para a caixa de entrada.
 * 100% sintético. O teor da publicação NUNCA pode chegar ao outbox nem à notificação.
 */
pg.types.setTypeParser(1082, (v: string) => v);
const N = (i: number) => String(i).padStart(20, "0");
const SENTINELA = "SENTINELA_TEOR_NAO_PERSISTIR";
const TEXT_5D = `Manifeste-se o autor no prazo de 5 (cinco) dias sobre a contestação. ${SENTINELA}`;
const pub = (n: number, over: Partial<PublicationInput> = {}): PublicationInput => ({
  publicationRef: `pub-${n}`, processNumber: N(n), availabilityDate: "2026-02-02", communicationType: "Intimação", text: TEXT_5D,
  confidentiality: "PUBLIC", recipientPoles: ["A"], monitoredAdvocateMatched: true, declaredPole: "ATIVO", ...over,
});

describe("notificações de prazo (outbox → caixa de entrada)", () => {
  let db: ScratchDb;
  let owner: pg.Client;
  let appPool: pg.Pool;
  let workerPool: pg.Pool;
  let svc: DeadlinesService;
  let paralegalId: string;
  const systemA = { kind: "system" as const, tenantId: ids.tenantA };

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    await seedSyntheticTenants(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    const pw = await hash(SYNTHETIC_PASSWORD, 4);
    const prof = (await owner.query(`INSERT INTO access_profiles (tenant_id, code, name) VALUES ($1,'paralegal','paralegal') RETURNING id`, [ids.tenantA])).rows[0].id;
    for (const cap of PROFILE_CAPABILITIES.paralegal) await owner.query(`INSERT INTO profile_capabilities (profile_id, capability) VALUES ($1,$2)`, [prof, cap]);
    paralegalId = (await owner.query(`INSERT INTO users (tenant_id, email, password_hash, display_name) VALUES ($1,'paralegal.alpha@example.test',$2,'P') RETURNING id`, [ids.tenantA, pw])).rows[0].id;
    await owner.query(`INSERT INTO memberships (tenant_id, user_id, profile_id) VALUES ($1,$2,$3)`, [ids.tenantA, paralegalId, prof]);
    appPool = new pg.Pool({ connectionString: db.appUrl, max: 2 });
    workerPool = new pg.Pool({ connectionString: db.workerUrl, max: 2 });
    appPool.on("error", () => undefined);
    workerPool.on("error", () => undefined);
    svc = new DeadlinesService(appPool, defaultTjdftCalendar());
  }, 120_000);

  afterAll(async () => {
    await appPool?.end();
    await workerPool?.end();
    await owner?.end();
    await db?.stop();
  });

  const eventsFor = async (deadlineId: string) =>
    (await owner.query(`SELECT id, event_type, payload FROM outbox_events WHERE event_type LIKE 'deadline.%' AND payload->>'deadlineId' = $1`, [deadlineId])).rows;

  it("ingestão de prazo novo emite deadline.review_required com payload mínimo (sem teor)", async () => {
    const r = await svc.ingest(systemA, pub(1));
    expect(r.created).toBe(true);
    const ev = await eventsFor(r.id!);
    expect(ev).toHaveLength(1);
    expect(ev[0].event_type).toBe("deadline.review_required");
    expect(ev[0].payload).toMatchObject({ deadlineId: r.id, processRef: N(1), audienceUserIds: [] });
    expect(JSON.stringify(ev[0].payload)).not.toContain(SENTINELA);
    // Reingestão da mesma publicação não cria novo evento.
    await svc.ingest(systemA, pub(1));
    expect(await eventsFor(r.id!)).toHaveLength(1);
  });

  it("worker distribui só para quem tem deadline:confirm no escritório e marca o evento como publicado", async () => {
    const r = await svc.ingest(systemA, pub(2));
    await processOnce(workerPool, "w-notif", { limit: 50 });
    const rows = (await owner.query(`SELECT tenant_id, user_id, kind, process_ref FROM notifications WHERE deadline_id = $1`, [r.id])).rows;
    expect(rows.map((x) => x.user_id)).toEqual([ids.userA]);
    expect(rows[0]).toMatchObject({ tenant_id: ids.tenantA, kind: "deadline.review_required", process_ref: N(2) });
    expect(rows.some((x) => x.user_id === paralegalId || x.user_id === ids.userB)).toBe(false);
    const [ev] = await eventsFor(r.id!);
    const st = await owner.query(`SELECT status FROM outbox_events WHERE id = $1`, [ev.id]);
    expect(st.rows[0].status).toBe("PUBLISHED");
  });

  it("reprocessar o mesmo evento não duplica a notificação", async () => {
    const r = await svc.ingest(systemA, pub(3));
    await processOnce(workerPool, "w-notif", { limit: 50 });
    const [ev] = await eventsFor(r.id!);
    const c = await workerPool.connect();
    try {
      const again = await c.query(`SELECT app_private.notify_fanout($1, $2, $3, $4::jsonb) AS n`, [ev.id, ids.tenantA, ev.event_type, JSON.stringify(ev.payload)]);
      expect(again.rows[0].n).toBe(0);
    } finally {
      c.release();
    }
    const n = await owner.query(`SELECT count(*)::int AS n FROM notifications WHERE deadline_id = $1`, [r.id]);
    expect(n.rows[0].n).toBe(1);
  });

  it("processo sob sigilo ou não verificado não expõe o número na notificação", async () => {
    const r = await svc.ingest(systemA, pub(4, { confidentiality: "RESTRICTED" }));
    expect(r.persisted).toBe(true);
    await processOnce(workerPool, "w-notif", { limit: 50 });
    const [ev] = await eventsFor(r.id!);
    expect(ev.payload.processRef).toBeNull();
    const row = (await owner.query(`SELECT process_ref FROM notifications WHERE deadline_id = $1`, [r.id])).rows[0];
    expect(row.process_ref).toBeNull();
  });

  it("o worker não consegue distribuir evento de um tenant como se fosse de outro", async () => {
    const r = await svc.ingest(systemA, pub(5));
    const [ev] = await eventsFor(r.id!);
    const c = await workerPool.connect();
    try {
      await expect(c.query(`SELECT app_private.notify_fanout($1, $2, $3, $4::jsonb)`, [ev.id, ids.tenantB, ev.event_type, JSON.stringify(ev.payload)])).rejects.toThrow(/NOTIFY_EVENT_MISMATCH/);
    } finally {
      c.release();
    }
  });

  it("a aplicação não cria nem apaga notificações diretamente", async () => {
    const c = await appPool.connect();
    try {
      await c.query("BEGIN");
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [ids.tenantA]);
      await expect(c.query(`DELETE FROM notifications`)).rejects.toThrow(/permission denied/);
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  });
});
