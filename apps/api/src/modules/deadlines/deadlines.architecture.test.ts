import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadDeadlinesConfig } from "./deadlines.config";

/**
 * Fronteiras do módulo de prazos: desligado por padrão e DESACOPLADO das integrações DJEN/DataJud e da coleta. A
 * ingestão de candidatos é uma porta de serviço (sem endpoint, sem rede) alimentada por quem decidir, após a decisão de LGPD.
 */
const here = __dirname;
const apiSrc = path.resolve(here, "..", "..");
const automationDir = path.resolve(here, "..", "deadlines-automation");
const domainPrazos =path.resolve(apiSrc, "..", "..", "..", "packages", "domain", "src", "prazos");
const read = (dir: string) => readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => ({ file: f, text: readFileSync(path.join(dir, f), "utf8") }));

describe("desabilitado por padrão", () => {
  it("sem variáveis, tudo desligado; só o literal 'true' liga", () => {
    expect(loadDeadlinesConfig({})).toEqual({ apiEnabled: false, reviewActionsEnabled: false, linksEnabled: false });
    for (const v of ["1", "TRUE", "yes", "on", " true", ""]) {
      expect(loadDeadlinesConfig({ PRAZOS_ENABLED: v, PRAZOS_REVIEW_ENABLED: v, PRAZOS_LINKS_ENABLED: v }), v).toEqual({ apiEnabled: false, reviewActionsEnabled: false, linksEnabled: false });
    }
    expect(loadDeadlinesConfig({ PRAZOS_ENABLED: "true" })).toEqual({ apiEnabled: true, reviewActionsEnabled: false, linksEnabled: false });
    // vínculos são independentes da revisão de prazos
    expect(loadDeadlinesConfig({ PRAZOS_LINKS_ENABLED: "true" })).toEqual({ apiEnabled: false, reviewActionsEnabled: false, linksEnabled: true });
  });

  it(".env.example não habilita nada (flags só comentadas)", () => {
    const env = readFileSync(path.resolve(apiSrc, "..", "..", "..", ".env.example"), "utf8");
    expect(env).not.toMatch(/^\s*PRAZOS_ENABLED\s*=/m);
    expect(env).not.toMatch(/^\s*PRAZOS_REVIEW_ENABLED\s*=/m);
    expect(env).not.toMatch(/^\s*PRAZOS_LINKS_ENABLED\s*=/m);
    expect(env).not.toMatch(/^\s*ADVOCATE_ID_KEYRING\s*=/m); // o segredo nunca vem do repositório
  });
});

describe("desacoplamento do DJEN, do DataJud e da coleta", () => {
  const files = read(here);

  it("o módulo de prazos não importa integrações, coleta, worker nem faz chamadas de rede", () => {
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const { file, text } of files) {
      expect(text, file).not.toMatch(/from\s+["'][^"']*(legal-integrations|djen|datajud|collection|jurisprudencia|upstream-http)[^"']*["']/i);
      expect(text, file).not.toMatch(/\bfetch\s*\(|node:https?|undici|axios|XMLHttpRequest/);
      expect(text, file).not.toMatch(/apps\/worker|@juridico-ia\/worker/);
    }
  });

  it("a ingestão de candidatos não é exposta como endpoint (porta de serviço apenas)", () => {
    const controller = files.find((f) => f.file === "deadlines.controller.ts")!.text;
    expect(controller).not.toMatch(/\.ingest\(|reevaluateAll/);
  });

  it("o domínio de prazos é puro: sem banco, framework, rede, sistema de arquivos ou integrações", () => {
    for (const { file, text } of read(domainPrazos)) {
      const imports = [...text.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
      for (const spec of imports) {
        expect(spec, `${file}: ${spec}`).toMatch(/^(\.\.?\/|node:crypto$)/); // só módulos locais e node:crypto (hash)
      }
      expect(text, file).not.toMatch(/\bfetch\s*\(/);
    }
  });

  it("o registro no AppModule não injeta clientes DJEN/DataJud no serviço de prazos", () => {
    const app = readFileSync(path.join(apiSrc, "app.module.ts"), "utf8");
    const line = app.split(/\r?\n/).find((l) => l.includes("DEADLINES_SERVICE"))!;
    expect(line).toBeDefined();
    expect(line).not.toMatch(/Djen|Datajud|Collection|LAB_CONFIG/);
  });

  it("nenhuma outra parte do código depende do módulo de prazos (só o AppModule o registra)", () => {
    const stack = [apiSrc];
    const offenders: string[] = [];
    while (stack.length) {
      const dir = stack.pop()!;
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          // Exceção única e deliberada (D-033): o módulo de automação COMPÕE o `ingest` e o cadastro de advogado. A dependência é de mão única.
          if (p !== here && p !== automationDir) stack.push(p);
        } else if (e.name.endsWith(".ts") && e.name !== "app.module.ts" && /modules\/deadlines|deadlines\.(service|controller)/.test(readFileSync(p, "utf8"))) offenders.push(p);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("o módulo de prazos não conhece a automação (dependência de mão única)", () => {
    const stack = [here];
    const offenders: string[] = [];
    while (stack.length) {
      const dir = stack.pop()!;
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) stack.push(p);
        else if (e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") && /deadlines-automation/.test(readFileSync(p, "utf8"))) offenders.push(p);
      }
    }
    expect(offenders).toEqual([]);
  });
});
