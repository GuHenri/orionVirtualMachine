#!/usr/bin/env node
/**
 * Base "Engenharia do produto" do dashboard: atividade REAL do repositório (git + GitHub CLI autenticado).
 * Uso: node scripts/dashboard/coleta-projeto.mjs [saida.csv]
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const SAIDA = process.argv[2] ?? "dados/projeto-atividade.csv";
const REPO = "CAMPUSCEUB/orionJuridico";
const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

const EQUIPE = [
  [/gu.?henri|gustavo/i, "Gustavo Henrique"],
  [/igorr0cha|[íi]gor/i, "Ígor Rocha"],
  [/joaodelabio|jo[ãa]o|labio/i, "João Gabriel"],
];
const pessoa = (texto) => EQUIPE.find(([re]) => re.test(texto))?.[1] ?? "Professor/automação";

const linhas = new Map();
const somar = (data, autor, tipo) => {
  const k = JSON.stringify([data, autor, tipo]);
  linhas.set(k, (linhas.get(k) ?? 0) + 1);
};

for (const l of run("git", ["log", "origin/main", "--no-merges", "--format=%as|%an %ae"]).trim().split("\n")) {
  const [data, autor] = l.split("|");
  somar(data, pessoa(autor), "Commit");
}
const prs = JSON.parse(run("gh", ["pr", "list", "--repo", REPO, "--state", "merged", "--limit", "500", "--json", "mergedAt,author"]));
for (const p of prs) somar(p.mergedAt.slice(0, 10), pessoa(p.author?.login ?? ""), "Pull request mesclado");
const issues = JSON.parse(run("gh", ["issue", "list", "--repo", REPO, "--state", "closed", "--limit", "500", "--json", "closedAt,assignees,author"]));
for (const i of issues) somar(i.closedAt.slice(0, 10), pessoa(i.assignees?.[0]?.login ?? i.author?.login ?? ""), "Issue concluída");

const csv = (v) => `"${String(v).replace(/"/g, '""')}"`;
const coletadoEm = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
const saida = ["data,integrante,tipo_atividade,quantidade,coletado_em"];
for (const [k, n] of [...linhas].sort()) saida.push([...JSON.parse(k).map(csv), n, csv(coletadoEm)].join(","));
mkdirSync(path.dirname(SAIDA), { recursive: true });
writeFileSync(SAIDA, saida.join("\n") + "\n");
const total = (t) => [...linhas].filter(([k]) => JSON.parse(k)[2] === t).reduce((s, [, n]) => s + n, 0);
console.log(`commits ${total("Commit")}, PRs mesclados ${total("Pull request mesclado")}, issues concluídas ${total("Issue concluída")} em ${SAIDA}`);
