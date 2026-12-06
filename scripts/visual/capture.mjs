#!/usr/bin/env node
/**
 * Captura screenshots (zoom 100%, deviceScaleFactor 1) de uma página do apps/web em várias resoluções e mede
 * overflow/densidade. Sem backend: sobe uma API de sessão FALSA e intercepta o BFF com fixtures SINTÉTICAS.
 *
 * Uso: node scripts/visual/capture.mjs --path /mission-control --fixtures mission-control --out <dir> [--base-url http://localhost:3000] [--sizes 1280x720,1920x1080]
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : def;
};
const PAGE_PATH = arg("path", "/mission-control");
const FIXTURES = arg("fixtures", "mission-control");
const OUT = path.resolve(arg("out", path.join(ROOT, ".visual-out")));
const BASE_URL = arg("base-url", "");
const SIZES = arg("sizes", "1280x720,1366x768,1440x900,1920x1080,2560x1440,3440x1440")
  .split(",")
  .map((s) => s.split("x").map(Number));
const WEB_PORT = Number(arg("web-port", 3100));
const API_PORT = Number(arg("api-port", 3901));

const fixture = (await import(pathToFileURL(path.join(ROOT, "scripts/visual/fixtures", `${FIXTURES}.mjs`)).href)).default;

// API de sessão falsa (só o que o servidor Next consulta em `requireSession`).
const api = http.createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.url?.startsWith("/v1/auth/sessao")) {
    res.end(JSON.stringify({ escopo: "TENANT", onboardingEstado: "ACTIVE", nome: "Advogado Sintético", perfil: "lawyer", capacidades: ["ai:generate"], nivelDeIdentidade: "VERIFICADA" }));
  } else {
    res.statusCode = 404;
    res.end("{}");
  }
});
await new Promise((r) => api.listen(API_PORT, "127.0.0.1", r));

let web = null;
let base = BASE_URL;
if (!base) {
  base = `http://127.0.0.1:${WEB_PORT}`;
  web = spawn("npx", ["next", "dev", "--port", String(WEB_PORT)], { cwd: path.join(ROOT, "apps/web"), shell: true, env: { ...process.env, API_URL: `http://127.0.0.1:${API_PORT}`, NEXT_TELEMETRY_DISABLED: "1" }, stdio: "ignore" });
}
const stop = () => {
  api.close();
  if (web) spawn("taskkill", ["/pid", String(web.pid), "/T", "/F"], { shell: true, stdio: "ignore" }).on("error", () => web.kill());
};
process.on("exit", stop);

for (let i = 0; i < 90; i++) {
  try {
    const r = await fetch(`${base}/login`);
    if (r.status < 500) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 1000));
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const report = [];
for (const [width, height] of SIZES) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "pt-BR" });
  await context.addCookies([{ name: "jid", value: "visual-synthetic", url: base }]);
  await context.route("**/api/bff/**", (route) => {
    const hit = fixture(new URL(route.request().url()).pathname);
    return hit ? route.fulfill({ status: hit.status, contentType: "application/json", body: JSON.stringify(hit.body) }) : route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
  });
  const page = await context.newPage();
  await page.goto(`${base}${PAGE_PATH}`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForTimeout(600);
  const tag = `${width}x${height}`;
  await page.screenshot({ path: path.join(OUT, `${tag}-viewport.png`) });
  await page.screenshot({ path: path.join(OUT, `${tag}-full.png`), fullPage: true });
  const m = await page.evaluate(() => {
    const doc = document.documentElement;
    const main = document.querySelector("main");
    const wide = [...document.querySelectorAll("main *")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === "visible" && e.clientWidth > 0).slice(0, 8).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(" ")[0]}`);
    const clipped = [...document.querySelectorAll("main *")].filter((e) => e.scrollHeight > e.clientHeight + 2 && ["auto", "scroll"].includes(getComputedStyle(e).overflowY)).slice(0, 8).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(" ")[0]}`);
    return {
      pageHeight: doc.scrollHeight,
      viewportHeight: innerHeight,
      horizontalOverflow: doc.scrollWidth > innerWidth,
      mainWidth: Math.round(main?.getBoundingClientRect().width ?? 0),
      overflowingElements: wide,
      innerScrollContainers: clipped,
    };
  });
  report.push({ viewport: tag, ...m, scrollsVertically: m.pageHeight > m.viewportHeight });
  await context.close();
}
await browser.close();
writeFileSync(path.join(OUT, "metrics.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
console.log(`Screenshots em ${OUT}`);
stop();
process.exit(0);
