import { Inject, Injectable, Module, OnModuleDestroy } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { APP_FILTER } from "@nestjs/core";
import { loadApiEnv, runtimeDatabaseUrl } from "@juridico-ia/config";
import { IdentityController } from "./modules/platform/identity/identity.controller";
import { HealthController } from "./modules/platform/health/health.controller";
import { IdentityService } from "./modules/platform/identity/identity.service";
import { createPool } from "./database/pool";
import { ModuleSkeletonsModule } from "./modules/skeletons.module";
import { FailClosedFilter } from "./http/fail-closed.filter";
import { DatajudClient } from "./modules/legal-integrations/datajud.client";
import { DjenClient } from "./modules/legal-integrations/djen.client";
import { defaultEvidenceDir, EvidenceStore } from "./modules/legal-integrations/evidence-explorer";
import { JurisprudenciaClient } from "./modules/legal-integrations/jurisprudencia.client";
import { LegalIntegrationsController } from "./modules/legal-integrations/legal-integrations.controller";
import { loadLabConfig, type LabConfig } from "./modules/legal-integrations/lab.config";
import { CollectionController } from "./modules/legal-integrations/collection/coleta.controller";
import { loadCollectionConfig, type CollectionRuntimeConfig } from "./modules/legal-integrations/collection/collection.config";
import { CollectionRunsRepository } from "./modules/legal-integrations/collection/collection-runs.repository";
import { defaultTjdftCalendar } from "@juridico-ia/domain";
import { DeadlinesController } from "./modules/deadlines/deadlines.controller";
import { loadDeadlinesConfig } from "./modules/deadlines/deadlines.config";
import { DeadlinesService } from "./modules/deadlines/deadlines.service";
import { AiAnalysisController } from "./modules/ai-analysis/ai-analysis.controller";
import { loadAiAnalysisConfig, type AiAnalysisRuntimeConfig } from "./modules/ai-analysis/ai-analysis.config";
import { AiAnalysisService, type PublicationSource } from "./modules/ai-analysis/ai-analysis.service";
import { djenPublicationSource } from "./modules/legal-integrations/djen-publication-source";
import { GeminiModelAdapter } from "./modules/ai-analysis/gateway/gemini.adapter";
import { loadGeminiConfig } from "./modules/ai-analysis/gateway/gemini.config";
import { PROCESS_ANALYSIS_MODEL, type ProcessAnalysisModelPort } from "./modules/ai-analysis/gateway/model-gateway.port";
import { DeadlineLinksController } from "./modules/deadlines/links.controller";
import { AdvocateLinksService } from "./modules/deadlines/links.service";
import { DeadlinesAutomationController } from "./modules/deadlines-automation/automation.controller";
import { loadAutomationConfig } from "./modules/deadlines-automation/automation.config";
import { DeadlinesAutomationService } from "./modules/deadlines-automation/automation.service";
import { loadMonitoringConfig } from "./modules/deadlines-automation/monitoring.config";
import { ProcessMonitoringController } from "./modules/deadlines-automation/monitoring.controller";
import { ProcessMonitoringService } from "./modules/deadlines-automation/monitoring.service";
import { AdminVerificationController } from "./modules/platform/auth/admin-verification.controller";
import { AuthController } from "./modules/platform/auth/auth.controller";
import { loadAuthConfig, type AuthRuntimeConfig } from "./modules/platform/auth/auth.config";
import { AuthGuard } from "./modules/platform/auth/auth-guard";
import { AuthService } from "./modules/platform/auth/auth.service";
import { createMailer } from "./modules/platform/auth/mailer";
import { DjenReferenceRegistry, OffOabRegistry } from "./modules/platform/auth/oab-registry";
import { OabVault } from "./modules/platform/auth/oab-vault";
import { RateLimiter } from "./modules/platform/auth/rate-limiter";
import { VerificationService } from "./modules/platform/auth/verification.service";
import { NotificationsController } from "./modules/notifications/notifications.controller";
import { NotificationsService } from "./modules/notifications/notifications.service";
import { structuredLog } from "@juridico-ia/observability";
import { keyringProblem, loadAdvocateKeyring } from "./modules/deadlines/advocate-identity";
import type pg from "pg";
import { SearchController, type SearchSources } from "./modules/platform/search/search.controller";
import { ProcessSearchService } from "./modules/platform/search/search.service";

@Injectable()
class PoolCloser implements OnModuleDestroy {
  constructor(@Inject("PG_POOL") private readonly pool: pg.Pool) {}
  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}

@Module({
  imports: [ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 60 }] }), ModuleSkeletonsModule],
  controllers: [HealthController, IdentityController, LegalIntegrationsController, CollectionController, DeadlinesController, DeadlineLinksController, DeadlinesAutomationController, ProcessMonitoringController, AuthController, AdminVerificationController, AiAnalysisController, NotificationsController, SearchController],
  providers: [
    // Pesquisa em processos: só leitura; cada fonte segue o interruptor do módulo de origem.
    { provide: "SEARCH_SERVICE", useFactory: (pool: pg.Pool) => new ProcessSearchService(pool), inject: ["PG_POOL"] },
    {
      provide: "SEARCH_SOURCES",
      useFactory: (): SearchSources => ({ prazos: loadDeadlinesConfig(process.env).apiEnabled, analises: loadAiAnalysisConfig(process.env).apiEnabled }),
    },
    // Caixa de entrada (ADR 017): só leitura e "marcar como lida"; quem cria é o worker.
    { provide: "NOTIFICATIONS_SERVICE", useFactory: (pool: pg.Pool) => new NotificationsService(pool), inject: ["PG_POOL"] },
    { provide: "AI_ANALYSIS_RUNTIME", useFactory: () => loadAiAnalysisConfig(process.env) },
    // Produção: Gemini. Sem GEMINI_API_KEY o adaptador falha fechado (MODEL_NOT_CONFIGURED); testes substituem a porta.
    { provide: PROCESS_ANALYSIS_MODEL, useFactory: () => new GeminiModelAdapter(loadGeminiConfig(process.env)) },
    {
      provide: "AI_ANALYSIS_SERVICE",
      useFactory: (pool: pg.Pool, model: ProcessAnalysisModelPort, runtime: AiAnalysisRuntimeConfig, publications: PublicationSource) =>
        new AiAnalysisService(pool, model, defaultTjdftCalendar(), runtime, publications),
      inject: ["PG_POOL", PROCESS_ANALYSIS_MODEL, "AI_ANALYSIS_RUNTIME", "AI_PUBLICATION_SOURCE"],
    },
    // Teor das publicações para a análise sem snapshot do DataJud (D-044): adaptador sobre o cliente DJEN existente.
    {
      provide: "AI_PUBLICATION_SOURCE",
      useFactory: (djen: DjenClient) => djenPublicationSource(djen),
      inject: [DjenClient],
    },
    { provide: "AUTOMATION_RUNTIME", useFactory: () => loadAutomationConfig(process.env) },
    // Cadastro/login/verificação da OAB (D-034). Sem chaveiro, o cadastro fica indisponível (falha fechada).
    { provide: "AUTH_CONFIG", useFactory: () => loadAuthConfig(process.env) },
    { provide: "RATE_LIMITER", useFactory: () => new RateLimiter() },
    { provide: "ADVOCATE_KEYRING", useFactory: () => loadAdvocateKeyring(process.env).keyring },
    { provide: "AUTH_VAULT", useFactory: (k: ReturnType<typeof loadAdvocateKeyring>["keyring"]) => (k ? new OabVault(k) : null), inject: ["ADVOCATE_KEYRING"] },
    { provide: "OAB_LOOKUP", useFactory: (cfg: AuthRuntimeConfig, djen: DjenClient) => (cfg.lookupMode === "djen" ? new DjenReferenceRegistry(djen) : new OffOabRegistry()), inject: ["AUTH_CONFIG", DjenClient] },
    { provide: "MAILER", useFactory: (cfg: AuthRuntimeConfig) => createMailer(cfg.mail, cfg.siteUrl), inject: ["AUTH_CONFIG"] },
    {
      provide: "AUTH_SERVICE",
      useFactory: (pool: pg.Pool, identity: IdentityService, cfg: AuthRuntimeConfig, vault: OabVault | null, lookup: OffOabRegistry, mailer: ReturnType<typeof createMailer>) => new AuthService(pool, identity, cfg, vault, lookup, mailer),
      inject: ["PG_POOL", IdentityService, "AUTH_CONFIG", "AUTH_VAULT", "OAB_LOOKUP", "MAILER"],
    },
    { provide: "AUTH_GUARD", useFactory: (identity: IdentityService, pool: pg.Pool) => new AuthGuard(identity, pool), inject: [IdentityService, "PG_POOL"] },
    {
      provide: "VERIFICATION_SERVICE",
      useFactory: (pool: pg.Pool, cfg: AuthRuntimeConfig, vault: OabVault | null, keyring: ReturnType<typeof loadAdvocateKeyring>["keyring"]) => new VerificationService(pool, cfg, vault, keyring),
      inject: ["PG_POOL", "AUTH_CONFIG", "AUTH_VAULT", "ADVOCATE_KEYRING"],
    },
    DeadlinesAutomationService,
    { provide: "MONITORING_RUNTIME", useFactory: () => loadMonitoringConfig(process.env) },
    ProcessMonitoringService,
    { provide: "LAB_CONFIG", useFactory: () => loadLabConfig(process.env) },
    { provide: "DEADLINES_RUNTIME", useFactory: () => loadDeadlinesConfig(process.env) },
    // Chaveiro de identidade (HMAC): ausente/inválido = recurso indisponível (falha fechada). O segredo nunca é registrado.
    { provide: "DEADLINE_LINKS_SERVICE", useFactory: (pool: pg.Pool) => {
        const load = loadAdvocateKeyring(process.env);
        const problem = keyringProblem(load, loadDeadlinesConfig(process.env).linksEnabled);
        if (problem) structuredLog("warn", "deadline_links.keyring", { ...problem });
        return new AdvocateLinksService(pool, load.keyring);
      },
      inject: ["PG_POOL"],
    },
    { provide: "DEADLINES_SERVICE", useFactory: (pool: pg.Pool, links: AdvocateLinksService) => new DeadlinesService(pool, defaultTjdftCalendar(), undefined, links), inject: ["PG_POOL", "DEADLINE_LINKS_SERVICE"] },
    { provide: "COLLECTION_RUNTIME", useFactory: () => loadCollectionConfig(process.env) },
    {
      provide: CollectionRunsRepository,
      useFactory: (pool: pg.Pool, rt: CollectionRuntimeConfig) => new CollectionRunsRepository(pool, rt.discoveryOverlapDays),
      inject: ["PG_POOL", "COLLECTION_RUNTIME"],
    },
    { provide: DatajudClient, useFactory: (cfg: LabConfig) => new DatajudClient(cfg), inject: ["LAB_CONFIG"] },
    { provide: EvidenceStore, useFactory: () => new EvidenceStore(defaultEvidenceDir()) },
    { provide: DjenClient, useFactory: (cfg: LabConfig) => new DjenClient(cfg), inject: ["LAB_CONFIG"] },
    { provide: JurisprudenciaClient, useFactory: (cfg: LabConfig) => new JurisprudenciaClient(cfg), inject: ["LAB_CONFIG"] },
    {
      provide: "PG_POOL",
      useFactory: () => {
        const env = loadApiEnv(process.env);
        const pool = createPool(runtimeDatabaseUrl(env));
        pool.on("error", () => undefined);
        return pool;
      },
    },
    {
      provide: "COOKIE_SECURE",
      useFactory: () => Boolean(loadApiEnv(process.env).COOKIE_SECURE),
    },
    {
      provide: IdentityService,
      useFactory: (pool: ReturnType<typeof createPool>) => {
        const env = loadApiEnv(process.env);
        return new IdentityService(pool, new TextEncoder().encode(env.SESSION_SECRET));
      },
      inject: ["PG_POOL"],
    },
    { provide: APP_FILTER, useClass: FailClosedFilter },
    PoolCloser,
  ],
})
export class AppModule {}
