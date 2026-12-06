#!/usr/bin/env node
"use strict";
/**
 * Motor deterministico de sincronizacao entre CAMPUSCEUB/orionJuridico e o GitHub Project #125.
 *
 * Uso:
 *   node scripts/github/project-sync.mjs status
 *   node scripts/github/project-sync.mjs create-issue --title "..." --labels "eap-1.5.4" --milestone "OJ Sprint 5 - Cockpit" --status "Todo"
 *   node scripts/github/project-sync.mjs move --issue 35 --status "In Progress" --assignee "igorr0cha"
 *   node scripts/github/project-sync.mjs reconcile [--dry-run]
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const SCHEMA_CACHE_PATH = path.join(REPO_ROOT, ".dev-data", "github-project-125-schema.json");
const OWNER = "CAMPUSCEUB";
const REPO = "orionJuridico";
const PROJECT_NUMBER = 125;

function parseArgs(argv) {
  const [command = "status", ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = rest[i + 1];
    if (!next || next.startsWith("--")) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return { command, flags };
}

function resolveAuthHeaders() {
  let cred = process.env.GH_PROJECT_TOKEN || process.env.GITHUB_TOKEN || "";
  if (!cred) {
    try {
      cred = execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {}
  }
  if (!cred) {
    try {
      const out = execFileSync("git", ["credential", "fill"], {
        input: "protocol=https\nhost=github.com\n\n",
        encoding: "utf8",
        stdio: ["pipe", "pipe", "ignore"],
      });
      for (const line of out.split(/\r?\n/)) {
        const match = line.match(/^pass(?:word)=(.+)$/);
        if (match) {
          cred = match[1].trim();
          break;
        }
      }
    } catch {}
  }
  if (!cred) {
    throw new Error("Credencial GitHub nao encontrada. Defina GH_PROJECT_TOKEN/GITHUB_TOKEN ou autentique via git credential / gh auth login.");
  }
  return {
    Authorization: `Bearer ${cred}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "OrionJuridico-BoardManager",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
  };
}

async function ghRest(method, endpoint, headers, payload) {
  const res = await fetch(`https://api.github.com${endpoint}`, {
    method,
    headers,
    body: payload !== undefined ? JSON.stringify(payload) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new Error(`GitHub REST ${method} ${endpoint} -> ${res.status}: ${data?.message || text}`);
  }
  return data;
}

async function ghGraphql(query, variables, headers) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers,
    body: JSON.stringify({ query, variables }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`GitHub GraphQL -> ${res.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

async function getProjectSchema(headers) {
  const query = `query($org:String!, $num:Int!) {
    organization(login: $org) {
      projectV2(number: $num) {
        id title url
        fields(first: 30) {
          nodes {
            ... on ProjectV2Field { id name dataType }
            ... on ProjectV2SingleSelectField { id name dataType options { id name } }
            ... on ProjectV2IterationField { id name dataType configuration { iterations { id title startDate duration } } }
          }
        }
        items(first: 50) {
          totalCount
          nodes {
            id
            content {
              ... on Issue { number title state url nodeId: id }
              ... on PullRequest { number title state url }
            }
            fieldValues(first: 15) {
              nodes {
                ... on ProjectV2ItemFieldSingleSelectValue { name optionId field { ... on ProjectV2FieldCommon { name } } }
                ... on ProjectV2ItemFieldIterationValue { title field { ... on ProjectV2FieldCommon { name } } }
              }
            }
          }
        }
      }
    }
  }`;
  const resp = await ghGraphql(query, { org: OWNER, num: PROJECT_NUMBER }, headers);
  if (resp.errors?.length) {
    return { available: false, reason: resp.errors.map((e) => e.message).join(" | "), project: null };
  }
  const proj = resp.data?.organization?.projectV2;
  if (!proj) {
    return { available: false, reason: `ProjectV2 #${PROJECT_NUMBER} nao encontrado.`, project: null };
  }
  const statusField = proj.fields.nodes.find((f) => f.name === "Status" && Array.isArray(f.options)) || null;
  fs.mkdirSync(path.dirname(SCHEMA_CACHE_PATH), { recursive: true });
  fs.writeFileSync(
    SCHEMA_CACHE_PATH,
    JSON.stringify(
      {
        updatedAt: new Date().toISOString(),
        projectId: proj.id,
        title: proj.title,
        url: proj.url,
        statusFieldId: statusField?.id || null,
        statusOptions: statusField?.options || [],
      },
      null,
      2,
    ),
    "utf8",
  );
  return { available: true, reason: null, project: proj, statusField };
}

async function setProjectItemStatus(headers, schema, issueNodeId, targetStatus) {
  if (!schema.available) return { synced: false, note: schema.reason };
  const { project, statusField } = schema;
  if (!statusField) return { synced: false, note: `Campo 'Status' nao encontrado no Project #${PROJECT_NUMBER}.` };
  let opt = statusField.options.find((o) => o.name.toLowerCase() === targetStatus.toLowerCase());
  if (!opt) {
    const norm = targetStatus.toLowerCase();
    const aliases = /^(todo|new|backlog)$/.test(norm)
      ? ["New", "Todo", "Backlog"]
      : /^(in progress|in_progress|doing)$/.test(norm)
        ? ["In progress", "In Progress"]
        : /^(in review|in_review|review)$/.test(norm)
          ? ["In review", "In Review", "In progress", "In Progress"]
          : /^(done|closed|completed)$/.test(norm)
            ? ["Done", "Completed"]
            : [];
    for (const cand of aliases) {
      opt = statusField.options.find((o) => o.name.toLowerCase() === cand.toLowerCase());
      if (opt) break;
    }
  }
  if (!opt) {
    return {
      synced: false,
      note: `Opcao '${targetStatus}' nao existe. Disponiveis: ${statusField.options.map((o) => o.name).join(", ")}`,
    };
  }

  let itemId = project.items.nodes.find((n) => n.content?.nodeId === issueNodeId)?.id || null;
  if (!itemId) {
    const addMut = `mutation($pid:ID!, $cid:ID!) { addProjectV2ItemById(input: { projectId: $pid, contentId: $cid }) { item { id } } }`;
    const addResp = await ghGraphql(addMut, { pid: project.id, cid: issueNodeId }, headers);
    if (addResp.errors?.length) return { synced: false, note: addResp.errors.map((e) => e.message).join(" | ") };
    itemId = addResp.data.addProjectV2ItemById.item.id;
  }

  const updMut = `mutation($pid:ID!, $iid:ID!, $fid:ID!, $oid:String!) { updateProjectV2ItemFieldValue(input: { projectId: $pid, itemId: $iid, fieldId: $fid, value: { singleSelectOptionId: $oid } }) { projectV2Item { id } } }`;
  const updResp = await ghGraphql(updMut, { pid: project.id, iid: itemId, fid: statusField.id, oid: opt.id }, headers);
  if (updResp.errors?.length) return { synced: false, note: updResp.errors.map((e) => e.message).join(" | ") };
  return { synced: true, itemId, status: opt.name };
}

async function resolveMilestoneNumber(headers, milestoneInput) {
  if (!milestoneInput) return null;
  if (/^\d+$/.test(String(milestoneInput))) return Number(milestoneInput);
  const milestones = await ghRest("GET", `/repos/${OWNER}/${REPO}/milestones?state=open&per_page=50`, headers);
  const needle = String(milestoneInput).toLowerCase();
  const match = milestones.find((m) => m.title.toLowerCase() === needle) || milestones.find((m) => m.title.toLowerCase().includes(needle));
  if (!match) throw new Error(`Milestone nao encontrada: ${milestoneInput}`);
  return match.number;
}

function normalizeStatusLabels(currentLabels, targetStatus) {
  const set = new Set((currentLabels || []).filter((l) => l !== "status:todo" && l !== "status:done"));
  const norm = String(targetStatus || "Todo").toLowerCase();
  if (norm === "todo") set.add("status:todo");
  else if (norm === "in progress" || norm === "in review") {
    set.delete("backlog");
    set.add("sprint:active");
  } else if (norm === "done") set.add("status:done");
  return [...set];
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const headers = resolveAuthHeaders();

  if (command === "status") {
    const [rawIssues, milestones, schema] = await Promise.all([
      ghRest("GET", `/repos/${OWNER}/${REPO}/issues?state=open&per_page=100`, headers),
      ghRest("GET", `/repos/${OWNER}/${REPO}/milestones?state=open&per_page=50`, headers),
      getProjectSchema(headers),
    ]);
    const issues = rawIssues.filter((i) => !i.pull_request);
    const project125 = schema.available
      ? {
          accessible: true,
          title: schema.project.title,
          url: schema.project.url,
          statusOptions: schema.statusField?.options.map((o) => o.name) || [],
          totalItems: schema.project.items.totalCount,
          items: schema.project.items.nodes.map((n) => ({
            number: n.content?.number,
            title: n.content?.title,
            state: n.content?.state,
            boardStatus: n.fieldValues.nodes.find((fv) => fv.field?.name === "Status")?.name || null,
          })),
        }
      : {
          accessible: false,
          url: `https://github.com/orgs/${OWNER}/projects/${PROJECT_NUMBER}/views/2`,
          note: `Escopo 'read:project'/'project' ausente no token atual; REST API de Issues/Labels/Milestones operacional. (${schema.reason})`,
        };

    console.log(
      JSON.stringify(
        {
          repository: `${OWNER}/${REPO}`,
          project125,
          openIssuesCount: issues.length,
          openIssues: issues.map((i) => ({
            number: i.number,
            title: i.title,
            milestone: i.milestone?.title || null,
            labels: i.labels.map((l) => l.name),
            assignees: i.assignees.map((a) => a.login),
          })),
          openMilestones: milestones.map((m) => ({
            number: m.number,
            title: m.title,
            open_issues: m.open_issues,
            closed_issues: m.closed_issues,
            due_on: m.due_on,
          })),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (command === "create-issue") {
    if (!flags.title) throw new Error("--title e obrigatorio para create-issue.");
    const body = flags["body-file"] ? fs.readFileSync(path.resolve(flags["body-file"]), "utf8") : flags.body || "";
    const status = flags.status || "Todo";
    const labels = normalizeStatusLabels(
      String(flags.labels || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      status,
    );
    const assignees = String(flags.assignees || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const payload = { title: flags.title, body, labels };
    if (assignees.length) payload.assignees = assignees;
    const msNum = await resolveMilestoneNumber(headers, flags.milestone);
    if (msNum) payload.milestone = msNum;

    const created = await ghRest("POST", `/repos/${OWNER}/${REPO}/issues`, headers, payload);
    const schema = await getProjectSchema(headers);
    const projectBoard = await setProjectItemStatus(headers, schema, created.node_id, status);
    console.log(
      JSON.stringify(
        {
          ok: true,
          number: created.number,
          url: created.html_url,
          title: created.title,
          labels: created.labels.map((l) => l.name),
          milestone: created.milestone?.title || null,
          projectBoard,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (command === "move") {
    const issueNum = Number(flags.issue);
    if (!issueNum || !flags.status) throw new Error("--issue <N> e --status <Status> sao obrigatorios para move.");
    const current = await ghRest("GET", `/repos/${OWNER}/${REPO}/issues/${issueNum}`, headers);
    const newLabels = normalizeStatusLabels(
      current.labels.map((l) => l.name),
      flags.status,
    );
    const patch = { labels: newLabels };
    if (flags.assignee) {
      const assignees = new Set(current.assignees.map((a) => a.login));
      assignees.add(flags.assignee);
      patch.assignees = [...assignees];
    }
    if (flags.close) patch.state = "closed";

    const updated = await ghRest("PATCH", `/repos/${OWNER}/${REPO}/issues/${issueNum}`, headers, patch);
    if (flags.comment) {
      await ghRest("POST", `/repos/${OWNER}/${REPO}/issues/${issueNum}/comments`, headers, { body: flags.comment });
    }
    const schema = await getProjectSchema(headers);
    const projectBoard = await setProjectItemStatus(headers, schema, updated.node_id, flags.status);
    console.log(
      JSON.stringify(
        {
          ok: true,
          number: updated.number,
          state: updated.state,
          url: updated.html_url,
          labels: updated.labels.map((l) => l.name),
          projectBoard,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (command === "reconcile") {
    const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
    const [pulls, rawClosed, schema] = await Promise.all([
      ghRest("GET", `/repos/${OWNER}/${REPO}/pulls?state=open&per_page=50`, headers),
      ghRest("GET", `/repos/${OWNER}/${REPO}/issues?state=closed&per_page=30`, headers),
      getProjectSchema(headers),
    ]);
    const closedIssues = rawClosed.filter((i) => !i.pull_request);
    const actions = [];
    const dryRun = Boolean(flags["dry-run"]);

    const branchMatch = branch.match(/^(?:feature|fix|docs|chore)\/(\d+)-/);
    if (branchMatch) {
      const branchIssue = Number(branchMatch[1]);
      try {
        const cur = await ghRest("GET", `/repos/${OWNER}/${REPO}/issues/${branchIssue}`, headers);
        if (cur && !cur.pull_request) {
          const pr = pulls.find((p) => p.head?.ref === branch || new RegExp(`#${branchIssue}\\b`).test(`${p.title} ${p.body || ""}`));
          const target = pr ? "In Review" : "In Progress";
          if (dryRun) {
            actions.push({ issue: branchIssue, branch, plannedStatus: target, dryRun: true });
          } else {
            const lbls = normalizeStatusLabels(
              cur.labels.map((l) => l.name),
              target,
            );
            await ghRest("PATCH", `/repos/${OWNER}/${REPO}/issues/${branchIssue}`, headers, { labels: lbls });
            const projectBoard = await setProjectItemStatus(headers, schema, cur.node_id, target);
            actions.push({ issue: branchIssue, branch, appliedStatus: target, projectBoard });
          }
        }
      } catch {}
    }

    for (const ci of closedIssues) {
      const cLabels = ci.labels.map((l) => l.name);
      if (cLabels.includes("status:todo")) {
        if (dryRun) {
          actions.push({ issue: ci.number, reason: "closed_with_status_todo", plannedStatus: "Done", dryRun: true });
        } else {
          const lbls = normalizeStatusLabels(cLabels, "Done");
          await ghRest("PATCH", `/repos/${OWNER}/${REPO}/issues/${ci.number}`, headers, { labels: lbls });
          const projectBoard = await setProjectItemStatus(headers, schema, ci.node_id, "Done");
          actions.push({ issue: ci.number, reason: "closed_with_status_todo", appliedStatus: "Done", projectBoard });
        }
      }
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          branch,
          openPullRequests: pulls.map((p) => ({ number: p.number, title: p.title, head: p.head?.ref })),
          projectAccessible: schema.available,
          actions,
        },
        null,
        2,
      ),
    );
    return;
  }

  throw new Error(`Comando desconhecido: ${command}. Use status | create-issue | move | reconcile`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
