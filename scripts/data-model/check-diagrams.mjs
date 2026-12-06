#!/usr/bin/env node
/**
 * Roda as verificações da skill diagram-design (self_check.py e verify_geometry.py) em cada SVG das páginas
 * geradas em Docs/data-model/. Cada SVG é verificado isolado: com várias figuras na mesma página, o
 * verify_geometry acusaria sobreposições falsas entre diagramas diferentes.
 * Uso: npm run data-model:check   (requer Python 3)
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DOCS = path.join(ROOT, "Docs", "data-model");
const SKILL = path.join(ROOT, ".agents", "skills", "diagram-design", "scripts");

const python = ["python3", "python"].find((p) => spawnSync(p, ["--version"]).status === 0);
if (!python) {
  console.error("Python 3 não encontrado: as verificações da diagram-design precisam dele.");
  process.exit(1);
}

const pages = [path.join(DOCS, "conceitual.html"), path.join(DOCS, "origem-dos-dados.html"), ...readdirSync(path.join(DOCS, "dominios")).map((f) => path.join(DOCS, "dominios", f))];
const tmp = mkdtempSync(path.join(os.tmpdir(), "oj-diagrams-"));
let failures = 0;
let checked = 0;
try {
  for (const page of pages) {
    const html = readFileSync(page, "utf8");
    // @font-face aponta para a fonte local em assets/fonts; o self_check recusa qualquer url() em CSS, então sai daqui.
    const head = html.split("<body>")[0].replace(/@font-face\{[^}]*\}/g, "");
    for (const svg of html.match(/<svg[\s\S]*?<\/svg>/g) ?? []) {
      const slug = /aria-labelledby="([\w-]+)-title/.exec(svg)?.[1] ?? `svg-${checked}`;
      const file = path.join(tmp, `${slug}.html`);
      writeFileSync(file, `${head}<body><div class="diagram-container">${svg}</div></body></html>`);
      checked += 1;
      for (const [script, args] of [["self_check.py", ["--offline"]], ["verify_geometry.py", []]]) {
        const r = spawnSync(python, [path.join(SKILL, script), ...args, file], { encoding: "utf8" });
        const out = `${r.stdout}${r.stderr}`;
        const bad = r.status !== 0 || /FAIL|[1-9]\d* finding/.test(out);
        if (bad) {
          failures += 1;
          console.error(`✗ ${path.relative(ROOT, page)} › ${slug} (${script})\n${out.trim()}\n`);
        }
      }
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
if (failures) {
  console.error(`${failures} verificação(ões) falharam em ${checked} diagramas.`);
  process.exit(1);
}
console.log(`Diagramas OK: ${checked} SVGs passaram em self_check e verify_geometry.`);
