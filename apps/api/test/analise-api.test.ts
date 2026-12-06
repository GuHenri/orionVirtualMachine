import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import pg from "pg";
import { hash } from "bcryptjs";
import type { INestApplication } from "@nestjs/common";
import { PROFILE_CAPABILITIES, analysisInputSchema, automaticAnalysisRequestSchema } from "@juridico-ia/contracts";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { DeterministicFakeModelAdapter } from "../src/modules/ai-analysis/gateway/fake.adapter";
import { AiAnalysisService } from "../src/modules/ai-analysis/ai-analysis.service";
import { djenPublicationSource } from "../src/modules/legal-integrations/djen-publication-source";
import { defaultTjdftCalendar } from "@juridico-ia/domain";
import { createTestApp } from "./create-app";
import { probePool } from "./support/pool-probe";
import { fixtures, ids, seedSyntheticTenants, SYNTHETIC_PASSWORD } from "./fixtures";

/**
 * Análise processual com IA: API, persistência, RLS, RBAC e minimização. 100% sintético e SEM rede: o `fetch` global é
 * trocado por um servidor Gemini simulado ANTES de criar o app, então o `GeminiModelAdapter` real é exercitado de ponta a ponta.
 */
pg.types.setTypeParser(1082, (v: string) => v);
const N = (i: number) => String(i).padStart(20, "0");
/* SECRET_SCAN_ALLOW_SYNTHETIC_BEGIN */
const FAKE_KEY = "FAKE-GEMINI-KEY-NAO-REAL-0001";
/* SECRET_SCAN_ALLOW_SYNTHETIC_END */
const SENTINEL = "SENTINELA_TEOR_NAO_PERSISTIR";
const TEXT = `Manifeste-se o autor no prazo de 15 dias sobre a contestação. ${SENTINEL}`;

const body = (n: number, over: Record<string, unknown> = {}) => ({
  processNumber: N(n),
  confidentiality: "PUBLIC",
  coverage: { djen: "ok", datajud: "ok" },
  publications: [{ publicationRef: `pub-${n}`, availabilityDate: "2026-11-03", communicationType: "Intimação", text: TEXT }],
  movements: [{ refId: `mov-${n}`, date: "2026-11-02", description: "Juntada de petição" }],
  ...over,
});
const cookieHeader = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc : [sc ?? ""]).map((c) => c.split(";")[0] ?? "").join("; ");
const csrfFrom = (sc: string[] | string | undefined) => (Array.isArray(sc) ? sc.join(";") : (sc ?? "")).match(/jcsrf=([^;]+)/)?.[1] ?? "";

type StubMode = "ok" | "invented-citation" | "thinking" | 401 | 429 | 500;
const stub = { mode: "ok" as StubMode, calls: [] as { url: string; key: string | null; body: string }[], onCall: undefined as (() => void | Promise<void>) | undefined };

/** Gemini simulado: reconstrói o insumo a partir do bloco de dados do prompt e responde com o fake determinístico. */
async function fakeGemini(url: string | URL | Request, init?: RequestInit): Promise<Response> {
  const text = String(init?.body ?? "");
  const headers = (init?.headers ?? {}) as Record<string, string>;
  stub.calls.push({ url: String(url), key: headers["x-goog-api-key"] ?? null, body: text });
  await stub.onCall?.();
  if (typeof stub.mode === "number") return new Response(JSON.stringify({ error: { message: "x" } }), { status: stub.mode });
  const user = JSON.parse(text).contents[0].parts[0].text as string;
  const data = JSON.parse(user.split("<<<DADOS_NAO_CONFIAVEIS_INICIO>>>\n")[1]!.split("\n<<<DADOS_NAO_CONFIAVEIS_FIM>>>")[0]!);
  const input = analysisInputSchema.parse({
    // O número do processo não vai ao provedor (minimização): o simulado usa um marcador.
    processNumber: "0",
    representedPole: data.representedPole === "NAO_INFORMADO" ? undefined : data.representedPole,
    confidentiality: "PUBLIC",
    coverage: data.coverage,
    publications: data.publications.map((p: { refId: string; date: string; type: string | null; text: string | null }) => ({ publicationRef: p.refId, availabilityDate: p.date, communicationType: p.type, text: p.text })),
    movements: data.movements.map((m: { refId: string; date: string; text: string | null }) => ({ refId: m.refId, date: m.date, description: m.text })),
    decisions: data.decisions.map((d: { refId: string; date: string; text: string | null }) => ({ refId: d.refId, date: d.date, summary: d.text })),
  });
  const raw = (await new DeterministicFakeModelAdapter(stub.mode === "invented-citation" ? "invented-citation" : "ok").analyze(input)).raw;
  if (stub.mode === "thinking") {
    // modelo com raciocínio: parte `thought` antes da resposta + versão concreta informada pelo provedor
    const parts = [{ thought: true, text: "Pensando sobre o prazo: {nao e json" }, { text: JSON.stringify(raw) }];
    return new Response(JSON.stringify({ modelVersion: "gemini-2.5-flash-lite-001", candidates: [{ finishReason: "STOP", content: { parts } }] }), { status: 200 });
  }
  const usageMetadata = { promptTokenCount: 1200, candidatesTokenCount: 300, thoughtsTokenCount: 0, totalTokenCount: 1500 };
  return new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(raw) }] } }], usageMetadata }), { status: 200 });
}

describe("análise processual com IA (API, persistência e isolamento)", () => {
  let db: ScratchDb;
  let app: INestApplication;
  let owner: pg.Client;
  let appPool: pg.Pool;
  let workerPool: pg.Pool;
  const session: Record<string, { cookie: string; csrf: string }> = {};
  const logs: string[] = [];
  const http = () => request(app.getHttpServer());
  const post = (path: string, who: string, payload: unknown = {}, headers: Record<string, string> = {}) => {
    const r = http().post(path).set("Cookie", session[who]!.cookie).set("x-csrf-token", session[who]!.csrf);
    for (const [k, v] of Object.entries(headers)) r.set(k, v);
    return r.send(payload as object);
  };
  const get = (path: string, who: string) => http().get(path).set("Cookie", session[who]!.cookie);
  const login = async (who: string, email: string, slug: string, target: INestApplication = app) => {
    const res = await request(target.getHttpServer()).post("/v1/auth/entrar").send({ email, password: SYNTHETIC_PASSWORD }).expect(200);
    session[who] = { cookie: cookieHeader(res.headers["set-cookie"]), csrf: csrfFrom(res.headers["set-cookie"]) };
  };
  async function addUser(email: string, profileCode: "paralegal" | "readonly") {
    const pw = await hash(SYNTHETIC_PASSWORD, 4);
    const prof = (await owner.query(`INSERT INTO access_profiles (tenant_id, code, name) VALUES ($1,$2,$2) RETURNING id`, [ids.tenantA, profileCode])).rows[0].id;
    for (const cap of PROFILE_CAPABILITIES[profileCode]) await owner.query(`INSERT INTO profile_capabilities (profile_id, capability) VALUES ($1,$2)`, [prof, cap]);
    const user = (await owner.query(`INSERT INTO users (tenant_id, email, password_hash, display_name) VALUES ($1,$2,$3,$2) RETURNING id`, [ids.tenantA, email, pw])).rows[0].id;
    await owner.query(`INSERT INTO memberships (tenant_id, user_id, profile_id) VALUES ($1,$2,$3)`, [ids.tenantA, user, prof]);
  }
  const generate = async (n: number, over: Record<string, unknown> = {}, who = "lawyerA") => {
    const r = await post("/v1/analises-processuais", who, body(n, over));
    expect([n, r.status, r.body.code]).toEqual([n, 201, undefined]);
    return r.body.analise as { id: string; status: string };
  };

  beforeAll(async () => {
    vi.stubGlobal("fetch", fakeGemini);
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    await seedSyntheticTenants(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    appPool = new pg.Pool({ connectionString: db.appUrl, max: 2 });
    workerPool = new pg.Pool({ connectionString: db.workerUrl, max: 1 });
    await addUser("paralegal.alpha@example.test", "paralegal");
    await addUser("readonly.alpha@example.test", "readonly");
    // ADR 016 (#61): só processo cadastrado como público (sigilo_level 0, vindo do DataJud) chega à IA.
    // N(21) fica de fora (o teste de RF09 o cadastra como sigiloso) e N(99), para o caso de sigilo não verificado.
    for (const tenant of [ids.tenantA, ids.tenantB]) {
      for (const i of [...Array(91).keys(), 431, 459, 530]) {
        if (i === 21) continue;
        await owner.query(`INSERT INTO tracked_processes (tenant_id, process_number, sigilo_level) VALUES ($1,$2,0)`, [tenant, N(i)]);
      }
    }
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
      AI_ANALYSIS_ENABLED: "true",
      AI_ANALYSIS_REVIEW_ENABLED: "true",
      GEMINI_API_KEY: FAKE_KEY,
      // Limites altos: a suíte dispara dezenas de análises em segundos. Cotas e vazão têm testes próprios.
      AI_ANALYSIS_PER_MINUTE: "1000",
      AI_ANALYSIS_MAX_CONCURRENT: "20",
      AI_ANALYSIS_DAILY_LIMIT: "10000",
      AI_ANALYSIS_DAILY_TOKENS: "100000000",
    });
    app = await createTestApp();
    await login("lawyerA", fixtures.tenantA.email, fixtures.tenantA.slug);
    await login("paralegalA", "paralegal.alpha@example.test", fixtures.tenantA.slug);
    await login("readonlyA", "readonly.alpha@example.test", fixtures.tenantA.slug);
    await login("lawyerB", fixtures.tenantB.email, fixtures.tenantB.slug);
  }, 180_000);

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await app?.close();
    await Promise.allSettled([owner?.end(), appPool?.end(), workerPool?.end()]);
    await db?.stop();
  });

  describe("acesso e segurança", () => {
    it("exige sessão e CSRF", async () => {
      await http().get("/v1/analises-processuais").expect(401);
      const r = await http().post("/v1/analises-processuais").set("Cookie", session.lawyerA!.cookie).send(body(1));
      expect([r.status, r.body.code]).toEqual([403, "CSRF"]);
    });

    it("sem ai:generate (readonly) é negado e auditado", async () => {
      const r = await post("/v1/analises-processuais", "readonlyA", body(1));
      expect([r.status, r.body.code]).toEqual([403, "ACCESS_DENIED"]);
      expect((await owner.query(`SELECT 1 FROM audit_events WHERE action='authorization.denied' AND entity='process_analysis' AND entity_id='ai:generate'`)).rowCount).toBeGreaterThan(0);
    });

    it("tenant vindo do cliente nunca é autoridade", async () => {
      const a = await post("/v1/analises-processuais", "lawyerA", body(1, { tenantId: ids.tenantB }));
      expect([a.status, a.body.code]).toEqual([403, "TENANT_CLAIM_REJECTED"]);
      const b = await get(`/v1/analises-processuais?tenantId=${ids.tenantB}`, "lawyerA");
      expect([b.status, b.body.code]).toEqual([403, "TENANT_CLAIM_REJECTED"]);
    });

    it("corpo fora do schema (campo extra, processo não numérico) é 400 sem ecoar valores", async () => {
      const r = await post("/v1/analises-processuais", "lawyerA", body(1, { processNumber: "abc", extra: SENTINEL }));
      expect([r.status, r.body.code]).toEqual([400, "VALIDATION_ERROR"]);
      expect(JSON.stringify(r.body)).not.toContain(SENTINEL);
    });

    it("desligado por padrão: sem AI_ANALYSIS_ENABLED nada responde", async () => {
      const saved = process.env.AI_ANALYSIS_ENABLED;
      delete process.env.AI_ANALYSIS_ENABLED;
      const off = await createTestApp();
      try {
        await login("offLawyer", fixtures.tenantA.email, fixtures.tenantA.slug, off);
        const r = await request(off.getHttpServer()).get("/v1/analises-processuais").set("Cookie", session.offLawyer!.cookie);
        expect([r.status, r.body.code]).toEqual([403, "AI_ANALYSIS_DISABLED"]);
      } finally {
        process.env.AI_ANALYSIS_ENABLED = saved;
        await off.close();
      }
    });

    it("sem AI_ANALYSIS_REVIEW_ENABLED, aprovar e publicar ficam bloqueados", async () => {
      const saved = process.env.AI_ANALYSIS_REVIEW_ENABLED;
      delete process.env.AI_ANALYSIS_REVIEW_ENABLED;
      const noReview = await createTestApp();
      try {
        await login("noReview", fixtures.tenantA.email, fixtures.tenantA.slug, noReview);
        const fake = "11111111-1111-4111-8111-1111111111ff";
        for (const path of [`/v1/analises-processuais/${fake}/aprovar`, `/v1/analises-processuais/${fake}/publicar`]) {
          const r = await request(noReview.getHttpServer()).post(path).set("Cookie", session.noReview!.cookie).set("x-csrf-token", session.noReview!.csrf).send({});
          expect([path, r.status, r.body.code]).toEqual([path, 403, "REVIEW_ACTIONS_DISABLED"]);
        }
      } finally {
        process.env.AI_ANALYSIS_REVIEW_ENABLED = saved;
        await noReview.close();
      }
    });

    it("flag ligada sem GEMINI_API_KEY falha fechada (503) e não persiste nada", async () => {
      const saved = process.env.GEMINI_API_KEY;
      delete process.env.GEMINI_API_KEY;
      const noKey = await createTestApp();
      const before = (await owner.query(`SELECT count(*)::int AS n FROM process_analyses`)).rows[0].n;
      try {
        await login("noKey", fixtures.tenantA.email, fixtures.tenantA.slug, noKey);
        const r = await request(noKey.getHttpServer()).post("/v1/analises-processuais").set("Cookie", session.noKey!.cookie).set("x-csrf-token", session.noKey!.csrf).send(body(90));
        expect([r.status, r.body.code]).toEqual([503, "MODEL_NOT_CONFIGURED"]);
        expect((await owner.query(`SELECT count(*)::int AS n FROM process_analyses`)).rows[0].n).toBe(before);
      } finally {
        process.env.GEMINI_API_KEY = saved;
        await noKey.close();
      }
    });
  });

  describe("fluxo, revisão humana e guardrails", () => {
    it("modelo com raciocínio: partes `thought` são ignoradas e a versão concreta do modelo é gravada (RNF06)", async () => {
      stub.mode = "thinking";
      try {
        const a = await generate(62);
        const view = (await get(`/v1/analises-processuais/${a.id}`, "lawyerA").expect(200)).body;
        expect(view.analise.rastreabilidade.modeloId).toBe("gemini-2.5-flash-lite-001");
      } finally {
        stub.mode = "ok";
      }
    });

    it("gera um RASCUNHO para revisão: prazo só candidato, aplicabilidade não verificada, motor determinístico, nenhum prazo criado", async () => {
      const before = stub.calls.length;
      const a = await generate(10);
      expect(a.status).toBe("REVIEW_REQUIRED");
      expect(stub.calls.length).toBe(before + 1);
      const view = (await get(`/v1/analises-processuais/${a.id}`, "lawyerA").expect(200)).body;
      expect(view.analise).toMatchObject({ origem: "IA", exigeRevisaoHumana: true });
      const r = view.analise.resultado;
      expect(r).toMatchObject({ format: "decision-support-v1", status: "REVIEW_REQUIRED" });
      expect(r.sections).toEqual({ processSummary: { status: "OK", issues: [] }, assistedSuggestions: { status: "OK", issues: [] } });
      expect(r.assistedSuggestions.obligations[0].deadline).toMatchObject({ quantity: 15, status: "VERIFICATION_REQUIRED" });
      expect(r.assistedSuggestions.obligations[0].applicability).toBe("NOT_VERIFIED");
      expect(view.analise.prazosProvisorios[0]).toMatchObject({ candidateIndex: 0, provisional: true, requiresHumanConfirmation: true });
      expect(view.analise.rastreabilidade).toMatchObject({ modeloId: "gemini-flash-lite-latest", versaoDoPrompt: "analise-processual-v5" });
      expect(view.analise.rastreabilidade.inputSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(view.trilha[0]).toMatchObject({ acao: "GENERATED", ator: "SYSTEM", para: "REVIEW_REQUIRED" });
      // a IA não cria nem confirma prazo: process_deadlines continua vazio
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_deadlines`)).rows[0].n).toBe(0);
    });

    it("a requisição ao provedor leva a chave só no cabeçalho e isola o teor no bloco de dados", async () => {
      await generate(11);
      const call = stub.calls[stub.calls.length - 1]!;
      expect(call.key).toBe(FAKE_KEY);
      expect(call.url).not.toContain(FAKE_KEY);
      expect(call.body).not.toContain(FAKE_KEY);
      const parsed = JSON.parse(call.body);
      expect(parsed.systemInstruction.parts[0].text).not.toContain(SENTINEL);
      expect(parsed.contents[0].parts[0].text).toContain(SENTINEL);
    });

    it("minimização e consumo: o número do processo não vai ao provedor; tokens voltam na resposta e na auditoria (só números)", async () => {
      const r = await post("/v1/analises-processuais", "lawyerA", body(70, { representedPole: "PASSIVO", processContext: { classe: "Execução de Título Extrajudicial" } })).expect(201);
      const call = stub.calls[stub.calls.length - 1]!;
      expect(call.body).not.toContain(N(70));
      const data = JSON.parse(JSON.parse(call.body).contents[0].parts[0].text.split("<<<DADOS_NAO_CONFIAVEIS_INICIO>>>\n")[1].split("\n<<<DADOS_NAO_CONFIAVEIS_FIM>>>")[0]);
      expect(data).toMatchObject({ representedPole: "PASSIVO", processContext: { classe: "Execução de Título Extrajudicial" } });
      expect(JSON.parse(call.body).generationConfig.maxOutputTokens).toBeGreaterThan(0);
      expect(r.body.consumo).toEqual({ promptTokens: 1200, outputTokens: 300, thinkingTokens: 0, totalTokens: 1500 });
      expect(r.body.analise.resultado.representedPole).toBe("PASSIVO");
      const audit = (await owner.query(`SELECT metadata FROM audit_events WHERE action='ai.analysis.generated' AND entity_id=$1`, [r.body.analise.id])).rows[0].metadata;
      expect(audit).toMatchObject({ usage: { input: 1200, output: 300, thinking: 0, total: 1500 }, sections: { processSummary: "OK", assistedSuggestions: "OK" } });
      expect(JSON.stringify(audit)).not.toContain(SENTINEL);
    });

    it("contexto acima do limite configurado é recusado com 413 ANTES de chamar o provedor (cota da camada gratuita)", async () => {
      const before = stub.calls.length;
      const big = "a".repeat(16_000);
      const pubs = [1, 2].map((i) => ({ publicationRef: `pub-71-${i}`, availabilityDate: "2026-11-03", text: big }));
      const r = await post("/v1/analises-processuais", "lawyerA", body(71, { publications: pubs }));
      expect([r.status, r.body.code]).toEqual([413, "CONTEXTO_EXCEDE_LIMITE"]);
      expect(stub.calls.length).toBe(before);
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_analyses WHERE process_number=$1`, [N(71)])).rows[0].n).toBe(0);
    });

    it("análise antiga (formato anterior, sem `format`) continua legível sem conversão", async () => {
      const legacy = { status: "REVIEW_REQUIRED", summary: "Resumo antigo.", commands: [], deadlineCandidates: [], triageSuggestion: null, citations: [], warnings: [], reviewReasons: ["REVISAO_HUMANA_OBRIGATORIA"] };
      const id = (
        await owner.query(
          `INSERT INTO process_analyses (tenant_id, process_number, status, confidentiality, input_sha256, model_id, prompt_version, result, created_by)
           VALUES ($1,$2,'REVIEW_REQUIRED','PUBLIC',$3,'gemini-flash-lite-latest','analise-processual-v3',$4,$5) RETURNING id`,
          [ids.tenantA, N(72), "a".repeat(64), JSON.stringify(legacy), ids.userA],
        )
      ).rows[0].id;
      const view = (await get(`/v1/analises-processuais/${id}`, "lawyerA").expect(200)).body;
      expect(view.analise.resultado).toEqual(legacy);
    });

    it("apoio (ai:generate) gera, mas não rejeita, aprova nem publica", async () => {
      const a = await generate(12, {}, "paralegalA");
      for (const path of ["rejeitar", "aprovar", "publicar"]) {
        const r = await post(`/v1/analises-processuais/${a.id}/${path}`, "paralegalA", { justificativa: "justificativa valida" });
        expect([path, r.status, r.body.code]).toEqual([path, 403, "ACCESS_DENIED"]);
      }
      expect((await owner.query(`SELECT status FROM process_analyses WHERE id=$1`, [a.id])).rows[0].status).toBe("REVIEW_REQUIRED");
    });

    it("advogado aprova e publica; etapas não podem ser puladas nem repetidas; trilha completa", async () => {
      const a = await generate(13);
      const pulou = await post(`/v1/analises-processuais/${a.id}/publicar`, "lawyerA", {});
      expect([pulou.status, pulou.body.code]).toEqual([409, "INVALID_TRANSITION"]);
      const ok = await post(`/v1/analises-processuais/${a.id}/aprovar`, "lawyerA", { justificativa: "revisado integralmente" }).expect(200);
      expect(ok.body.analise).toMatchObject({ status: "APPROVED", decisao: { decididoPor: ids.userA } });
      const repete = await post(`/v1/analises-processuais/${a.id}/aprovar`, "lawyerA", {});
      expect(repete.status).toBe(409);
      const pub = await post(`/v1/analises-processuais/${a.id}/publicar`, "lawyerA", {}).expect(200);
      expect(pub.body.analise.status).toBe("PUBLISHED");
      const trilha = (await get(`/v1/analises-processuais/${a.id}`, "lawyerA")).body.trilha.map((t: { acao: string; ator: string }) => `${t.acao}:${t.ator}`);
      expect(trilha).toEqual(["GENERATED:SYSTEM", "APPROVED:HUMAN", "PUBLISHED:HUMAN"]);
      const audits = (await owner.query(`SELECT action, origin FROM audit_events WHERE entity='process_analysis' AND entity_id=$1 ORDER BY created_at`, [a.id])).rows;
      expect(audits).toEqual([
        { action: "ai.analysis.generated", origin: "ai" },
        { action: "ai.analysis.approved", origin: "human" },
        { action: "ai.analysis.published", origin: "human" },
      ]);
    });

    it("rejeitar exige justificativa e é humano; rejeitada não aprova nem publica", async () => {
      const a = await generate(14);
      expect((await post(`/v1/analises-processuais/${a.id}/rejeitar`, "lawyerA", {})).status).toBe(400);
      const r = await post(`/v1/analises-processuais/${a.id}/rejeitar`, "lawyerA", { justificativa: "fundamento insuficiente" }).expect(200);
      expect(r.body.analise.status).toBe("REJECTED");
      expect((await post(`/v1/analises-processuais/${a.id}/aprovar`, "lawyerA", {})).status).toBe(409);
      expect((await post(`/v1/analises-processuais/${a.id}/publicar`, "lawyerA", {})).status).toBe(409);
    });

    it("Segredo de Justiça (RF09): bloqueia ANTES do provedor, seja pelo corpo ou pelo cadastro", async () => {
      const before = stub.calls.length;
      const viaBody = await post("/v1/analises-processuais", "lawyerA", body(20, { confidentiality: "RESTRICTED" }));
      expect([viaBody.status, viaBody.body.code]).toEqual([403, "SEGREDO_DE_JUSTICA_BLOQUEADO"]);
      await owner.query(`INSERT INTO tracked_processes (tenant_id, process_number, sigilo_level) VALUES ($1,$2,2)`, [ids.tenantA, N(21)]);
      const viaDb = await post("/v1/analises-processuais", "lawyerA", body(21, { confidentiality: "PUBLIC" }));
      expect([viaDb.status, viaDb.body.code]).toEqual([403, "SEGREDO_DE_JUSTICA_BLOQUEADO"]);
      expect(stub.calls.length).toBe(before); // provedor NUNCA acionado
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_analyses WHERE process_number IN ($1,$2)`, [N(20), N(21)])).rows[0].n).toBe(0);
      expect((await owner.query(`SELECT count(*)::int AS n FROM audit_events WHERE action='ai.analysis.denied_sigilo' AND result='DENIED'`)).rows[0].n).toBeGreaterThanOrEqual(2);
    });

    it("sigilo não verificado (ADR 016, #61): processo sem cadastro é bloqueado ANTES do provedor, mesmo alegando PUBLIC", async () => {
      const before = stub.calls.length;
      const r = await post("/v1/analises-processuais", "lawyerA", body(99, { confidentiality: "PUBLIC" }));
      expect([r.status, r.body.code]).toEqual([403, "SIGILO_NAO_VERIFICADO"]);
      expect(stub.calls.length).toBe(before);
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_analyses WHERE process_number=$1`, [N(99)])).rows[0].n).toBe(0);
      expect(
        (await owner.query(`SELECT count(*)::int AS n FROM audit_events WHERE action='ai.analysis.denied_sigilo' AND metadata->'reasons' ? 'SIGILO_NAO_VERIFICADO_RF09'`)).rows[0].n,
      ).toBe(1);
    });

    it("sem fonte com conteúdo: SOURCE_INCOMPLETE sem acionar o provedor; só rejeição humana a encerra", async () => {
      const before = stub.calls.length;
      const a = await generate(22, { publications: [{ publicationRef: "pub-22", availabilityDate: "2026-11-03", text: null }], movements: [] });
      expect(a.status).toBe("SOURCE_INCOMPLETE");
      expect(stub.calls.length).toBe(before);
      expect((await post(`/v1/analises-processuais/${a.id}/aprovar`, "lawyerA", {})).status).toBe(409);
      await post(`/v1/analises-processuais/${a.id}/rejeitar`, "lawyerA", { justificativa: "sem fontes suficientes" }).expect(200);
    });

    it("citação inventada pelo modelo rebaixa para SOURCE_INCOMPLETE (anti-alucinação)", async () => {
      stub.mode = "invented-citation";
      try {
        const a = await generate(23);
        expect(a.status).toBe("SOURCE_INCOMPLETE");
        const row = (await owner.query(`SELECT result FROM process_analyses WHERE id=$1`, [a.id])).rows[0].result;
        expect(row.reviewReasons).toContain("CITACAO_INEXISTENTE");
        expect(JSON.stringify(row)).not.toContain("REF-INVENTADA");
      } finally {
        stub.mode = "ok";
      }
    });

    it("falhas do provedor viram erro tipado, não persistem artefato e são auditadas sem conteúdo", async () => {
      for (const [mode, status, code] of [[429, 429, "MODEL_RATE_LIMITED"], [500, 503, "MODEL_UNAVAILABLE"], [401, 503, "MODEL_NOT_CONFIGURED"]] as const) {
        stub.mode = mode;
        try {
          const r = await post("/v1/analises-processuais", "lawyerA", body(30 + mode));
          expect([mode, r.status, r.body.code]).toEqual([mode, status, code]);
        } finally {
          stub.mode = "ok";
        }
      }
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_analyses WHERE process_number IN ($1,$2,$3)`, [N(459), N(530), N(431)])).rows[0].n).toBe(0);
      expect((await owner.query(`SELECT count(*)::int AS n FROM audit_events WHERE action='ai.analysis.failed' AND result='FAILURE'`)).rows[0].n).toBeGreaterThanOrEqual(3);
      // #72: a auditoria guarda o status HTTP do provedor (só o número), o que diferencia chave recusada de indisponibilidade.
      const statuses = (await owner.query(`SELECT metadata->>'code' AS code, metadata->'providerStatus' AS ps FROM audit_events WHERE action='ai.analysis.failed'`)).rows.map((r) => `${r.code}:${r.ps}`);
      expect(statuses).toEqual(expect.arrayContaining(["MODEL_RATE_LIMITED:429", "MODEL_UNAVAILABLE:500", "MODEL_NOT_CONFIGURED:401"]));
    });

    it("idempotência: mesma chave+corpo repete a resposta sem duplicar; corpo diferente é 409", async () => {
      const headers = { "Idempotency-Key": "ia-key-0001" };
      const calls = stub.calls.length;
      const one = await post("/v1/analises-processuais", "lawyerA", body(40), headers).expect(201);
      const two = await post("/v1/analises-processuais", "lawyerA", body(40), headers).expect(201);
      expect(two.body.analise.id).toBe(one.body.analise.id);
      expect(stub.calls.length).toBe(calls + 1);
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_analyses WHERE process_number=$1`, [N(40)])).rows[0].n).toBe(1);
      const other = await post("/v1/analises-processuais", "lawyerA", body(41), headers);
      expect([other.status, other.body.code]).toEqual([409, "IDEMPOTENCY_CONFLICT"]);
    });

    it("idempotência: nenhuma conexão do banco fica presa durante a chamada ao provedor e a requisição nunca segura duas", async () => {
      const probe = probePool(app.get<pg.Pool>("PG_POOL"));
      const heldDuringCall: number[] = [];
      // o adaptador guarda a referência do fetch ao ser criado: a medição fica no próprio Gemini simulado
      stub.onCall = () => void heldDuringCall.push(probe.active);
      try {
        probe.reset();
        await post("/v1/analises-processuais", "lawyerA", body(42), { "Idempotency-Key": "ia-key-0042" }).expect(201);
        expect(heldDuringCall).toEqual([0]);
        expect(probe.peak).toBe(1);
        expect(probe.active).toBe(0);
      } finally {
        stub.onCall = undefined;
        probe.restore();
      }
    });

    it("idempotência: falha do provedor libera a chave; repetir com a mesma chave executa de novo e grava uma única análise", async () => {
      const headers = { "Idempotency-Key": "ia-key-0043" };
      stub.mode = 500;
      try {
        expect((await post("/v1/analises-processuais", "lawyerA", body(43), headers)).status).toBeGreaterThanOrEqual(500);
      } finally {
        stub.mode = "ok";
      }
      await post("/v1/analises-processuais", "lawyerA", body(43), headers).expect(201);
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_analyses WHERE process_number=$1`, [N(43)])).rows[0].n).toBe(1);
      expect((await owner.query(`SELECT status FROM idempotency_keys WHERE key=$1`, ["ia-key-0043"])).rows).toEqual([{ status: "COMPLETED" }]);
    });

    it("idempotência: repetir a mesma chave enquanto a primeira chamada ao provedor executa devolve 409 IDEMPOTENCY_IN_PROGRESS (nunca 500) e grava uma única análise", async () => {
      const headers = { "Idempotency-Key": "ia-key-0044" };
      let dup: request.Response | undefined;
      // o provedor "segura" a primeira chamada até o pedido repetido terminar: sem depender de tempo
      stub.onCall = async () => {
        stub.onCall = undefined;
        dup = await post("/v1/analises-processuais", "lawyerA", body(44), headers);
      };
      try {
        await post("/v1/analises-processuais", "lawyerA", body(44), headers).expect(201);
        expect([dup?.status, dup?.body.code]).toEqual([409, "IDEMPOTENCY_IN_PROGRESS"]);
      } finally {
        stub.onCall = undefined;
      }
      expect((await owner.query(`SELECT count(*)::int AS n FROM process_analyses WHERE process_number=$1`, [N(44)])).rows[0].n).toBe(1);
    });
  });

  describe("isolamento e integridade no banco", () => {
    it("RLS: tenant B não lê nem decide análise do tenant A", async () => {
      const a = await generate(50);
      expect((await get(`/v1/analises-processuais/${a.id}`, "lawyerB")).status).toBe(404);
      expect((await post(`/v1/analises-processuais/${a.id}/rejeitar`, "lawyerB", { justificativa: "tentativa indevida" })).status).toBe(404);
      expect((await get("/v1/analises-processuais", "lawyerB").expect(200)).body.itens).toEqual([]);
      const client = await appPool.connect();
      try {
        await client.query("BEGIN");
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [ids.tenantB]);
        expect((await client.query(`SELECT count(*)::int AS n FROM process_analyses`)).rows[0].n).toBe(0);
        expect((await client.query(`SELECT count(*)::int AS n FROM process_analysis_reviews`)).rows[0].n).toBe(0);
        await client.query("ROLLBACK");
      } finally {
        client.release();
      }
    });

    it("sem DELETE para o app; worker sem acesso; trilha append-only e conteúdo imutável até para o dono", async () => {
      const a = await generate(51);
      await expect(appPool.query(`DELETE FROM process_analyses WHERE id=$1`, [a.id])).rejects.toThrow(/permission denied/i);
      await expect(appPool.query(`DELETE FROM process_analysis_reviews`)).rejects.toThrow(/permission denied/i);
      await expect(workerPool.query(`SELECT 1 FROM process_analyses`)).rejects.toThrow(/permission denied/i);
      await expect(owner.query(`UPDATE process_analysis_reviews SET to_status='X'`)).rejects.toThrow(/append-only/i);
      await expect(owner.query(`DELETE FROM process_analysis_reviews`)).rejects.toThrow(/append-only/i);
      await expect(owner.query(`UPDATE process_analyses SET result='{}'::jsonb WHERE id=$1`, [a.id])).rejects.toThrow(/imutaveis/i);
    });

    it("a IA não publica nem por SQL: REVIEW_REQUIRED→PUBLISHED é barrado e PUBLISHED exige decisão humana", async () => {
      const a = await generate(52);
      await expect(owner.query(`UPDATE process_analyses SET status='PUBLISHED', decided_by=$2, decided_at=now() WHERE id=$1`, [a.id, ids.userA])).rejects.toThrow(/nao permitida/i);
      await expect(owner.query(`UPDATE process_analyses SET status='APPROVED' WHERE id=$1`, [a.id])).rejects.toThrow(/check|decided/i);
    });

    it("o perfil lawyer recebeu ai:approve pela migration (aditivo) e o paralegal não", async () => {
      const caps = (await owner.query(`SELECT p.code, pc.capability FROM profile_capabilities pc JOIN access_profiles p ON p.id=pc.profile_id WHERE pc.capability='ai:approve'`)).rows.map((r) => r.code);
      expect(caps).toContain("lawyer");
      expect(caps).not.toContain("paralegal");
    });
  });

  describe("análise a partir do Orion (contexto automático, cache, consumo e cotas)", () => {
    const P = N(600);
    const snapshot = [
      {
        grau: "G1",
        classe: "Procedimento Comum Cível",
        assuntos: ["Dano Material"],
        orgaoJulgador: "Vara Cível Sintética",
        movimentos: [
          { data: "2026-03-02T10:00:00", codigo: 26, descricao: "Distribuído por sorteio", complementos: [] },
          { data: "2026-09-01T10:00:00", codigo: 51, descricao: "Conclusos para decisão", complementos: [] },
          { data: "2026-11-20T10:00:00", codigo: 11, descricao: "Decisão de saneamento", complementos: [] },
        ],
        restritoPorSigilo: false,
      },
    ];
    const auto = (n: string, over: Record<string, unknown> = {}) => post("/v1/analises-processuais", "lawyerA", { modo: "ORION", processNumber: n, ...over });

    beforeAll(async () => {
      await owner.query(
        `INSERT INTO tracked_processes (tenant_id, process_number, sigilo_level, datajud_quality, snapshot, movement_count, last_publication_at)
         VALUES ($1,$2,0,'CONCLUSIVE',$3,3,'2026-11-21')`,
        [ids.tenantA, P, JSON.stringify(snapshot)],
      );
      const adv = (
        await owner.query(
          `INSERT INTO monitored_advocates (tenant_id, uf, identity_hmac, key_id, oab_hint, created_by) VALUES ($1,'DF',$2,'k1','12',$3) RETURNING id`,
          [ids.tenantA, "c".repeat(64), ids.userA],
        )
      ).rows[0].id;
      await owner.query(`INSERT INTO process_representations (tenant_id, process_number, advocate_id, pole, declared_by) VALUES ($1,$2,$3,'PASSIVO',$4)`, [ids.tenantA, P, adv, ids.userA]);
      await owner.query(
        `INSERT INTO process_deadlines (tenant_id, publication_ref, process_number, rule_id, origin, status, suggested_due_date, act_kind)
         VALUES ($1,'pub-600',$2,'regra-sintetica','EXTRACTED','PENDING_REVIEW','2026-12-14','QUESITOS')`,
        [ids.tenantA, P],
      );
      await owner.query(`INSERT INTO tracked_processes (tenant_id, process_number, sigilo_level, datajud_quality) VALUES ($1,$2,NULL,'NONE'),($1,$3,1,'NONE')`, [ids.tenantA, N(601), N(602)]);
    });

    it("lista os processos acompanhados com polo, prazos e cota; sigilo esconde até a classe", async () => {
      const r = (await get("/v1/analises-processuais/processos", "lawyerA").expect(200)).body;
      const item = r.itens.find((i: { numeroProcesso: string }) => i.numeroProcesso === P);
      expect(item).toMatchObject({ sigilo: "PUBLICO", classe: "Procedimento Comum Cível", polos: ["PASSIVO"], prazosRegistrados: 1, datajud: "CONCLUSIVE", podeAnalisar: true });
      const fechados = r.itens.filter((i: { numeroProcesso: string }) => [N(601), N(602)].includes(i.numeroProcesso));
      expect(fechados.map((i: { sigilo: string; classe: unknown; podeAnalisar: boolean }) => [i.sigilo, i.classe, i.podeAnalisar]).sort()).toEqual([
        ["NAO_VERIFICADO", null, false],
        ["SEGREDO_DE_JUSTICA", null, false],
      ]);
      expect(r.cota).toMatchObject({ limiteDiario: 10_000 });
      // Prioridade da página principal: prazo do motor (a confirmar) e ordem pelo mais urgente.
      expect(item.proximoPrazo).toEqual({ data: "2026-12-14", confirmado: false });
      expect(item.atencao.motivos[0]).toMatch(/^Prazo (vence|vencido).*sugerido pelo motor, a confirmar/);
      expect(r.itens[0].atencao.nivel).not.toBe("BAIXA");
      const ordem = ["URGENTE", "ALTA", "MEDIA", "BAIXA"];
      const niveis = r.itens.map((i: { atencao: { nivel: string } }) => ordem.indexOf(i.atencao.nivel));
      expect([...niveis].sort((a, b) => a - b)).toEqual(niveis);
      expect(fechados.every((i: { acaoSugerida: unknown }) => i.acaoSugerida === null)).toBe(true);
      // Outro escritório não vê os processos deste.
      const b = (await get("/v1/analises-processuais/processos", "lawyerB").expect(200)).body;
      expect(b.itens.some((i: { numeroProcesso: string }) => i.numeroProcesso === P)).toBe(false);
    });

    it("processo só com prazo extraído (DataJud não respondeu) também aparece: sigilo não verificado, IA bloqueada, prazo a conferir", async () => {
      await owner.query(
        `INSERT INTO process_deadlines (tenant_id, publication_ref, process_number, rule_id, origin, status, availability_date, act_kind)
         VALUES ($1,'pub-603',$2,'regra-sintetica','EXTRACTED','PENDING_REVIEW','2026-11-20','QUESITOS')`,
        [ids.tenantA, N(603)],
      );
      const r = (await get("/v1/analises-processuais/processos", "lawyerA").expect(200)).body;
      const item = r.itens.find((i: { numeroProcesso: string }) => i.numeroProcesso === N(603));
      expect(item).toMatchObject({ sigilo: "NAO_VERIFICADO", classe: null, datajud: "NONE", movimentacoes: 0, podeAnalisar: false, prazosAConferir: 1, ultimaPublicacao: "2026-11-20", acaoSugerida: null });
      expect(item.atencao).toMatchObject({ nivel: "MEDIA", motivos: ["1 prazo(s) aguardando sua conferência"] });
      const b = (await get("/v1/analises-processuais/processos", "lawyerB").expect(200)).body;
      expect(b.itens.some((i: { numeroProcesso: string }) => i.numeroProcesso === N(603))).toBe(false);
      stub.calls.length = 0;
      // Conhecido pelo prazo, mas sem sigilo verificado: 403 sem chamar o provedor (trava padrão, ADR 016).
      expect((await auto(N(603))).body.code).toBe("SIGILO_NAO_VERIFICADO");
      expect(stub.calls).toHaveLength(0);
    });

    it("monta o contexto sozinho: movimentos do DataJud, polo e prazos registrados; consumo persistido", async () => {
      stub.calls.length = 0;
      const r = await auto(P);
      expect([r.status, r.body.code]).toEqual([201, undefined]);
      expect(r.body.reaproveitada).toBe(false);
      expect(r.body.contexto).toMatchObject({ movimentacoes: { disponiveis: 3, enviadas: 2, meroExpediente: 1 }, polo: "DECLARADO", prazosRegistrados: 1, publicacoes: 0 });
      expect(r.body.analise.resultado.representedPole).toBe("PASSIVO");
      expect(r.body.analise.consumo).toEqual({ promptTokens: 1200, outputTokens: 300, thinkingTokens: 0, totalTokens: 1500 });
      expect(stub.calls).toHaveLength(1);
      const sent = stub.calls[0]!.body;
      expect(sent).toContain("Decisão de saneamento");
      expect(sent).toContain("QUESITOS");
      expect(sent).not.toContain("Conclusos para decisão");
      expect(sent).not.toContain(P);
      const row = (await owner.query(`SELECT usage FROM process_analyses WHERE id=$1`, [r.body.analise.id])).rows[0];
      expect(row.usage).toEqual({ input: 1200, output: 300, thinking: 0, total: 1500 });
      // Depois da análise, a lista traz a ação de maior prioridade sugerida pela IA e a prioridade dela entre os motivos.
      const lista = (await get("/v1/analises-processuais/processos", "lawyerA").expect(200)).body;
      const depois = lista.itens.find((i: { numeroProcesso: string }) => i.numeroProcesso === P);
      expect(depois.acaoSugerida).toMatchObject({ descricao: expect.any(String) });
      expect(depois.atencao.motivos.some((m: string) => /IA sugeriu prioridade .* \(sujeito a revisão\)/.test(m))).toBe(true);
      await expect(owner.query(`UPDATE process_analyses SET usage='{}'::jsonb WHERE id=$1`, [r.body.analise.id])).rejects.toThrow(/imutaveis/);
    });

    it("mesmo contexto: reaproveita a análise sem chamar o provedor (auditado); novaAnalise força nova chamada", async () => {
      stub.calls.length = 0;
      const first = (await auto(P)).body;
      expect(first.reaproveitada).toBe(true);
      expect(stub.calls).toHaveLength(0);
      const audit = await owner.query(`SELECT count(*)::int AS n FROM audit_events WHERE action='ai.analysis.reused' AND entity_id=$1`, [first.analise.id]);
      expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
      const fresh = await auto(P, { novaAnalise: true });
      expect([fresh.status, fresh.body.reaproveitada]).toEqual([201, false]);
      expect(fresh.body.analise.id).not.toBe(first.analise.id);
      expect(stub.calls).toHaveLength(1);
    });

    it("teor opcional no pedido entra no contexto (e no hash): análise nova", async () => {
      stub.calls.length = 0;
      const r = await auto(P, { publications: [{ publicationRef: "pub-600", availabilityDate: "2026-11-21", communicationType: "Intimação", text: TEXT }] });
      expect([r.status, r.body.reaproveitada, r.body.contexto.publicacoes]).toEqual([201, false, 1]);
      expect(stub.calls).toHaveLength(1);
    });

    it("processo não acompanhado: 404; sigilo não verificado ou segredo: 403 sem chamar o provedor", async () => {
      stub.calls.length = 0;
      expect((await auto(N(699))).body.code).toBe("PROCESSO_NAO_ACOMPANHADO");
      expect((await auto(N(601))).body.code).toBe("SIGILO_NAO_VERIFICADO");
      expect((await auto(N(602))).body.code).toBe("SEGREDO_DE_JUSTICA_BLOQUEADO");
      expect(stub.calls).toHaveLength(0);
      expect((await post("/v1/analises-processuais", "lawyerA", { modo: "ORION", processNumber: P, extra: 1 })).status).toBe(400);
    });

    it("exceção D-044 (AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO): sigilo não verificado vai à IA com teor do DJEN, auditado; segredo confirmado segue bloqueado", async () => {
      await owner.query(
        `INSERT INTO process_deadlines (tenant_id, publication_ref, process_number, rule_id, origin, status, availability_date, act_kind)
         VALUES ($1,'pub-604',$2,'regra-sintetica','EXTRACTED','PENDING_REVIEW','2026-11-24','QUESITOS')`,
        [ids.tenantA, N(604)],
      );
      const fake = new DeterministicFakeModelAdapter("ok");
      const djenCalls: unknown[] = [];
      // Adaptador real sobre um DJEN falso: prova o filtro (sem teor fica de fora) e o formato enviado à fonte.
      const djen = djenPublicationSource({
        search: async (q: unknown) => {
          djenCalls.push(q);
          return {
            upstream: { failure: null },
            comunicacoes: [
              { id: 77, dataDisponibilizacao: "2026-11-24", tipoComunicacao: "Intimação", texto: "TEOR SINTETICO DJEN: intime-se a parte para apresentar quesitos em 15 dias." },
              { id: 78, dataDisponibilizacao: "2026-11-25", tipoComunicacao: "Intimação", texto: null },
            ],
          } as never;
        },
      });
      const limits = { allowUnverifiedSigilo: true, dailyAnalysesPerTenant: 10_000, dailyTokensPerTenant: 100_000_000, callsPerMinute: 1000, maxConcurrent: 20 };
      const service = new AiAnalysisService(appPool, fake, defaultTjdftCalendar(), limits, djen);
      const principal = { userId: ids.userA, tenantId: ids.tenantA, profileId: ids.profileA, profileCode: "lawyer", capabilities: [] };

      const lista = await service.listProcesses(principal);
      expect(lista.itens.find((i) => i.numeroProcesso === N(604))).toMatchObject({ sigilo: "NAO_VERIFICADO", podeAnalisar: true });
      expect(lista.itens.find((i) => i.numeroProcesso === N(602))).toMatchObject({ sigilo: "SEGREDO_DE_JUSTICA", podeAnalisar: false });

      const out = await service.generateFromOrion(principal, automaticAnalysisRequestSchema.parse({ modo: "ORION", processNumber: N(604) }));
      expect(fake.calls).toBe(1);
      expect(djenCalls).toEqual([{ numeroProcesso: N(604), pagina: 1 }]);
      expect(out.contexto).toMatchObject({ publicacoes: 1, datajud: "NONE" });
      expect(out.analise.confidencialidade).toBe("UNKNOWN");
      const allowed = await owner.query(`SELECT count(*)::int AS n FROM audit_events WHERE action='ai.analysis.sigilo_unverified_allowed' AND tenant_id=$1`, [ids.tenantA]);
      expect(allowed.rows[0].n).toBe(1);
      // O teor do DJEN não é persistido (ADR 013).
      const leak = await owner.query(`SELECT count(*)::int AS n FROM process_analyses WHERE result::text LIKE '%TEOR SINTETICO DJEN%'`);
      expect(leak.rows[0].n).toBe(0);

      // Segredo de justiça confirmado: bloqueado mesmo com a exceção, sem DJEN nem provedor.
      const err = await service.generateFromOrion(principal, automaticAnalysisRequestSchema.parse({ modo: "ORION", processNumber: N(602) })).catch((e: unknown) => e);
      expect((err as { getResponse(): { code: string } }).getResponse().code).toBe("SEGREDO_DE_JUSTICA_BLOQUEADO");
      expect(fake.calls).toBe(1);
      expect(djenCalls).toHaveLength(1);
    });

    it("cota diária do escritório: esgotada, recusa com 429 antes do provedor e audita", async () => {
      const fake = new DeterministicFakeModelAdapter("ok");
      const service = new AiAnalysisService(appPool, fake, defaultTjdftCalendar(), { dailyAnalysesPerTenant: 1 });
      const principal = { userId: ids.userA, tenantId: ids.tenantA, profileId: ids.profileA, profileCode: "lawyer", capabilities: [] };
      // O escritório A já gerou várias análises hoje nesta suíte: a cota de 1 está esgotada.
      const err = await service.generate(principal, analysisInputSchema.parse(body(88)), { reuse: false }).catch((e: unknown) => e);
      expect((err as { getStatus(): number }).getStatus()).toBe(429);
      expect((err as { getResponse(): { code: string } }).getResponse().code).toBe("COTA_DIARIA_ESGOTADA");
      expect(fake.calls).toBe(0);
      const denied = await owner.query(`SELECT count(*)::int AS n FROM audit_events WHERE action='ai.analysis.quota_denied' AND tenant_id=$1`, [ids.tenantA]);
      expect(denied.rows[0].n).toBe(1);
    });
  });

  describe("minimização (D-015/D-018): teor, prompt e chave nunca persistidos nem logados", () => {
    it("o sentinela do teor e a chave não aparecem em nenhuma tabela nem nos logs", async () => {
      await generate(60);
      expect(stub.calls.some((c) => c.body.includes(SENTINEL))).toBe(true); // o teor chegou ao provedor simulado...
      const tables = (await owner.query(`SELECT tablename FROM pg_tables WHERE schemaname='public'`)).rows.map((r) => r.tablename as string);
      for (const t of tables) {
        const hit = await owner.query(`SELECT count(*)::int AS n FROM "${t}" x WHERE x::text LIKE $1 OR x::text LIKE $2`, [`%${SENTINEL}%`, `%${FAKE_KEY}%`]);
        expect([t, hit.rows[0].n]).toEqual([t, 0]); // ...mas não foi gravado em lugar algum
      }
      const out = logs.join("\n");
      expect(out).not.toContain(SENTINEL);
      expect(out).not.toContain(FAKE_KEY);
    });

    it("o hash do insumo é estável a ordem/caixa/espaços e muda com o conteúdo", async () => {
      const a = await generate(61);
      const b = await generate(61, { publications: [{ publicationRef: "pub-61", availabilityDate: "2026-11-03", communicationType: "Intimação", text: `  ${TEXT.toUpperCase()}  ` }] });
      const c = await generate(61, { movements: [{ refId: "mov-61", date: "2026-11-02", description: "Outra movimentação" }] });
      const h = async (id: string) => (await owner.query(`SELECT input_sha256 FROM process_analyses WHERE id=$1`, [id])).rows[0].input_sha256 as string;
      expect(await h(a.id)).toBe(await h(b.id));
      expect(await h(a.id)).not.toBe(await h(c.id));
    });
  });
});
