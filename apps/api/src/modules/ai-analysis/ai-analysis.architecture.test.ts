import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadAiAnalysisConfig } from "./ai-analysis.config";

/**
 * Fronteiras da análise processual com IA (ADR 013): desligada por padrão; SÓ o `gateway/` fala com o provedor; o módulo
 * não depende de integrações/coleta/prazos; o domínio e os contratos continuam puros (sem rede, sem banco).
 */
const here = __dirname;
const apiSrc = path.resolve(here, "..", "..");
const repo = path.resolve(apiSrc, "..", "..", "..");
const src = (dir: string) => readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => ({ file: f, text: readFileSync(path.join(dir, f), "utf8") }));

describe("desabilitado por padrão", () => {
  it("sem variáveis, tudo desligado; só o literal 'true' liga", () => {
    expect(loadAiAnalysisConfig({})).toEqual({
      apiEnabled: false,
      reviewActionsEnabled: false,
      maxInputChars: 30_000,
      maxMovements: 40,
      dailyAnalysesPerTenant: 50,
      dailyTokensPerTenant: 300_000,
      maxConcurrent: 2,
      callsPerMinute: 10,
      cacheHours: 24,
      allowUnverifiedSigilo: false,
    });
    expect(loadAiAnalysisConfig({ AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO: "1" }).allowUnverifiedSigilo).toBe(false);
    expect(loadAiAnalysisConfig({ AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO: "true" }).allowUnverifiedSigilo).toBe(true);
    for (const v of ["1", "TRUE", "yes", "on", " true", ""]) {
      expect(loadAiAnalysisConfig({ AI_ANALYSIS_ENABLED: v, AI_ANALYSIS_REVIEW_ENABLED: v }), v).toMatchObject({ apiEnabled: false, reviewActionsEnabled: false });
    }
    expect(loadAiAnalysisConfig({ AI_ANALYSIS_ENABLED: "true" })).toMatchObject({ apiEnabled: true, reviewActionsEnabled: false });
  });

  it("teto do contexto: padrão de 30 mil caracteres; valor fora da faixa ou inválido volta ao padrão", () => {
    expect(loadAiAnalysisConfig({ AI_ANALYSIS_MAX_INPUT_CHARS: "12000" }).maxInputChars).toBe(12_000);
    for (const v of ["10", "999999", "abc", "1.5", ""]) expect(loadAiAnalysisConfig({ AI_ANALYSIS_MAX_INPUT_CHARS: v }).maxInputChars, v).toBe(30_000);
  });

  it("cotas, concorrência e cache: configuráveis, com faixa; fora dela volta ao padrão (nunca sem limite)", () => {
    expect(loadAiAnalysisConfig({ AI_ANALYSIS_DAILY_LIMIT: "5", AI_ANALYSIS_MAX_CONCURRENT: "1", AI_ANALYSIS_PER_MINUTE: "3", AI_ANALYSIS_CACHE_HOURS: "0" })).toMatchObject({
      dailyAnalysesPerTenant: 5,
      maxConcurrent: 1,
      callsPerMinute: 3,
      cacheHours: 0,
    });
    for (const v of ["0", "-1", "abc", "99999999999"]) {
      expect(loadAiAnalysisConfig({ AI_ANALYSIS_DAILY_LIMIT: v, AI_ANALYSIS_MAX_CONCURRENT: v, AI_ANALYSIS_DAILY_TOKENS: v }), v).toMatchObject({ dailyAnalysesPerTenant: 50, maxConcurrent: 2, dailyTokensPerTenant: 300_000 });
    }
  });

  it(".env.example não habilita nada nem traz chave (tudo comentado)", () => {
    const env = readFileSync(path.join(repo, ".env.example"), "utf8");
    for (const name of ["AI_ANALYSIS_ENABLED", "AI_ANALYSIS_REVIEW_ENABLED", "GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_TIMEOUT_MS"]) {
      expect(env, name).toMatch(new RegExp(`^# ${name}=`, "m"));
      expect(env, name).not.toMatch(new RegExp(`^\\s*${name}\\s*=\\s*\\S`, "m"));
    }
  });
});

describe("fronteira do provedor", () => {
  const moduleFiles = src(here);
  const gatewayFiles = src(path.join(here, "gateway"));

  it("só o gateway conhece o endpoint do Gemini, a chave e faz chamadas de rede", () => {
    expect(moduleFiles.length).toBeGreaterThanOrEqual(4);
    for (const { file, text } of moduleFiles) {
      expect(text, file).not.toMatch(/generativelanguage|GEMINI_API_KEY|x-goog-api-key/i);
      expect(text, file).not.toMatch(/\bfetch\s*\(|node:https?|undici|axios|XMLHttpRequest/);
      expect(text, file).not.toMatch(/gemini\.(adapter|config)/); // serviço/controller só enxergam a porta
    }
    expect(gatewayFiles.some((f) => /generativelanguage/.test(f.text))).toBe(true);
  });

  it("nada fora do módulo (exceto o AppModule) importa o gateway ou o provedor", () => {
    const stack = [apiSrc];
    const offenders: string[] = [];
    while (stack.length) {
      const dir = stack.pop()!;
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (p !== here) stack.push(p);
        } else if (e.name.endsWith(".ts") && e.name !== "app.module.ts" && /modules\/ai-analysis|generativelanguage|GEMINI_API_KEY/.test(readFileSync(p, "utf8"))) offenders.push(p);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("o módulo é desacoplado de integrações, coleta, prazos e worker", () => {
    for (const { file, text } of moduleFiles) {
      expect(text, file).not.toMatch(/from\s+["'][^"']*(legal-integrations|collection|deadlines|upstream-http)[^"']*["']/i);
      expect(text, file).not.toMatch(/apps\/worker|@juridico-ia\/worker/);
    }
  });

  it("o AppModule injeta só a porta e o banco no serviço (sem clientes DJEN/DataJud/coleta)", () => {
    const app = readFileSync(path.join(apiSrc, "app.module.ts"), "utf8");
    const at = app.indexOf('provide: "AI_ANALYSIS_SERVICE"');
    expect(at).toBeGreaterThan(-1);
    const block = app.slice(at, app.indexOf("inject:", at) + 60).split("}")[0]!; // só o provider do serviço
    expect(block).toContain("PROCESS_ANALYSIS_MODEL");
    expect(block).not.toMatch(/Djen|Datajud|Collection|LAB_CONFIG/);
  });
});

describe("domínio e contratos permanecem puros", () => {
  it("packages/domain/src/analise: só módulos locais, contratos e node:crypto; sem rede", () => {
    for (const { file, text } of src(path.join(repo, "packages", "domain", "src", "analise"))) {
      const imports = [...text.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
      for (const spec of imports) expect(spec, `${file}: ${spec}`).toMatch(/^(\.\.?\/|node:crypto$|@juridico-ia\/contracts$)/);
      expect(text, file).not.toMatch(/\bfetch\s*\(/);
    }
  });

  it("o prompt é versionado e a instrução de sistema não interpola dados do processo", () => {
    const prompt = readFileSync(path.join(here, "gateway", "prompt.ts"), "utf8");
    expect(prompt).toMatch(/PROMPT_VERSION\s*=\s*"analise-processual-v\d+"/);
    const systemBlock = prompt.slice(prompt.indexOf("export const SYSTEM_INSTRUCTION"), prompt.indexOf("].join"));
    expect(systemBlock).not.toMatch(/\$\{(?!DATA_OPEN|DATA_CLOSE)/);
  });
});
