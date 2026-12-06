#!/usr/bin/env node
"use strict";
/**
 * Sincroniza customizacoes Dual-Provider:
 *   Fonte canonica: .agents/ (rules/, skills/, agents/)
 *   Espelho Claude: .claude/ (rules/, skills/, agents/ transpilados)
 *
 * Uso:
 *   node scripts/governance/sync-agent-skills.cjs          # sincroniza + valida
 *   node scripts/governance/sync-agent-skills.cjs --check  # somente verifica (exit 1 se divergir)
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = path.resolve(__dirname, "../..");
const agentsRoot = path.join(root, ".agents");
const claudeRoot = path.join(root, ".claude");
const checkOnly = process.argv.includes("--check");

function sha256Buffer(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function listFilesRecursive(baseDir) {
  if (!fs.existsSync(baseDir)) return [];
  const results = [];
  function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        results.push(path.relative(baseDir, full).replace(/\\/g, "/"));
      }
    }
  }
  walk(baseDir);
  return results.sort();
}

function mapClaudeModel(model) {
  const m = String(model || "").trim().toLowerCase();
  if (m === "flash" || m === "flash_lite") return "haiku";
  if (m === "pro") return "opus";
  return m || "inherit";
}

function transpileAgentToClaude(rawMarkdown) {
  const norm = rawMarkdown.replace(/\r\n/g, "\n");
  const match = norm.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    throw new Error("Frontmatter YAML invalido no arquivo de subagente.");
  }
  const fmLines = match[1].split("\n");
  const body = match[2];

  let name = "";
  let model = "inherit";
  const descLines = [];
  let inDesc = false;
  let hasRunCommand = false;

  for (const line of fmLines) {
    if (/^\s*-\s*run_command\s*$/.test(line) || /^tools:.*run_command/.test(line)) {
      hasRunCommand = true;
    }
    const nameMatch = line.match(/^name:\s*(.+)$/);
    if (nameMatch) {
      name = nameMatch[1].trim();
      inDesc = false;
      continue;
    }
    const modelMatch = line.match(/^model:\s*(.+)$/);
    if (modelMatch) {
      model = mapClaudeModel(modelMatch[1]);
      inDesc = false;
      continue;
    }
    if (/^description:\s*>-?\s*$/.test(line)) {
      inDesc = true;
      continue;
    }
    const inlineDesc = line.match(/^description:\s*(.+)$/);
    if (inlineDesc) {
      descLines.push(inlineDesc[1].trim().replace(/^["']|["']$/g, ""));
      inDesc = false;
      continue;
    }
    if (inDesc) {
      if (/^[A-Za-z0-9_-]+:/.test(line)) {
        inDesc = false;
      } else {
        const trimmed = line.trim();
        if (trimmed) descLines.push(trimmed);
      }
    }
  }

  const toolsStr = hasRunCommand ? "Read, Grep, Glob, Bash" : "Read, Grep, Glob";
  const headerLines = [
    "---",
    `name: ${name}`,
    "description: >-",
    ...descLines.map((l) => `  ${l}`),
    `model: ${model}`,
    `tools: ${toolsStr}`,
    "---",
  ];
  const output = `${headerLines.join("\n")}\n${body}`.replace(/\n*$/, "\n");
  return Buffer.from(output, "utf8");
}

function removeEmptyDirs(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const sub = path.join(dir, entry.name);
      removeEmptyDirs(sub);
      if (fs.readdirSync(sub).length === 0) fs.rmdirSync(sub);
    }
  }
}

function syncMirrorDir(subdir, report) {
  const srcBase = path.join(agentsRoot, subdir);
  const dstBase = path.join(claudeRoot, subdir);
  const srcFiles = listFilesRecursive(srcBase);
  const dstFiles = listFilesRecursive(dstBase);
  const srcSet = new Set(srcFiles);

  for (const rel of srcFiles) {
    const srcPath = path.join(srcBase, rel);
    const dstPath = path.join(dstBase, rel);
    const srcBuf = fs.readFileSync(srcPath);

    if (!fs.existsSync(dstPath)) {
      if (checkOnly) {
        report.missingInMirror.push(`${subdir}/${rel}`);
      } else {
        fs.mkdirSync(path.dirname(dstPath), { recursive: true });
        fs.writeFileSync(dstPath, srcBuf);
        report.synced.push(`${subdir}/${rel}`);
      }
      continue;
    }

    const dstBuf = fs.readFileSync(dstPath);
    if (sha256Buffer(srcBuf) !== sha256Buffer(dstBuf)) {
      if (checkOnly) {
        report.diverged.push(`${subdir}/${rel}`);
      } else {
        fs.writeFileSync(dstPath, srcBuf);
        report.synced.push(`${subdir}/${rel}`);
      }
    }
  }

  for (const rel of dstFiles) {
    if (!srcSet.has(rel)) {
      if (checkOnly) {
        report.extraInMirror.push(`${subdir}/${rel}`);
      } else {
        fs.unlinkSync(path.join(dstBase, rel));
        report.removedFromMirror.push(`${subdir}/${rel}`);
      }
    }
  }

  if (!checkOnly) removeEmptyDirs(dstBase);
}

function syncAgents(report) {
  const srcBase = path.join(agentsRoot, "agents");
  const dstBase = path.join(claudeRoot, "agents");
  const srcFiles = listFilesRecursive(srcBase).filter((f) => f.endsWith(".md"));
  const dstFiles = listFilesRecursive(dstBase);
  const srcSet = new Set(srcFiles);

  for (const rel of srcFiles) {
    const srcPath = path.join(srcBase, rel);
    const dstPath = path.join(dstBase, rel);
    const expectedBuf = transpileAgentToClaude(fs.readFileSync(srcPath, "utf8"));

    if (!fs.existsSync(dstPath)) {
      if (checkOnly) {
        report.missingInMirror.push(`agents/${rel}`);
      } else {
        fs.mkdirSync(path.dirname(dstPath), { recursive: true });
        fs.writeFileSync(dstPath, expectedBuf);
        report.synced.push(`agents/${rel}`);
      }
      continue;
    }

    // checkout no Windows com core.autocrlf=true grava CRLF; o transpile gera LF. Compara com EOL normalizado.
    const currentBuf = Buffer.from(fs.readFileSync(dstPath, "utf8").replace(/\r\n/g, "\n"), "utf8");
    if (sha256Buffer(expectedBuf) !== sha256Buffer(currentBuf)) {
      if (checkOnly) {
        report.diverged.push(`agents/${rel}`);
      } else {
        fs.writeFileSync(dstPath, expectedBuf);
        report.synced.push(`agents/${rel}`);
      }
    }
  }

  for (const rel of dstFiles) {
    if (!srcSet.has(rel)) {
      if (checkOnly) {
        report.extraInMirror.push(`agents/${rel}`);
      } else {
        fs.unlinkSync(path.join(dstBase, rel));
        report.removedFromMirror.push(`agents/${rel}`);
      }
    }
  }

  if (!checkOnly) removeEmptyDirs(dstBase);
}

const report = {
  canonical: ".agents",
  mirror: ".claude",
  checkOnly,
  synced: [],
  removedFromMirror: [],
  diverged: [],
  missingInMirror: [],
  extraInMirror: [],
};

syncMirrorDir("rules", report);
syncMirrorDir("skills", report);
syncAgents(report);

const ok =
  report.diverged.length === 0 &&
  report.missingInMirror.length === 0 &&
  report.extraInMirror.length === 0;

console.log(JSON.stringify({ ok, ...report }, null, 2));

if (!ok) {
  console.error("Divergencia entre .agents/ e .claude/. Execute `npm run skills:sync` ou `./scripts/setup-agents.ps1`.");
  process.exit(1);
}

console.log(checkOnly ? "OK: .agents/ e .claude/ estao 100% sincronizados." : "OK: .claude/ sincronizado a partir de .agents/.");
