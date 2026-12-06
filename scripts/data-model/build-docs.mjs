#!/usr/bin/env node
/**
 * Gera a central de documentação visual do modelo de dados em Docs/data-model/.
 *
 * 1. Lê Docs/data-model/schema.sql (pg_dump --schema-only) e extrai tabelas, colunas e FKs.
 * 2. Confere o modelo curado (model.mjs) contra o schema e falha com a lista de divergências
 *    (tabela sem domínio, FK não documentada ou removida, coluna renomeada, evidência sumida).
 * 3. Escreve index.html, conceitual.html, origem-dos-dados.html e dominios/<id>.html (SVG inline, sem rede),
 *    com a identidade visual de theme.mjs (skill identidade-visual-docs).
 *
 * Não acessa banco nem dados: só lê o schema.sql e o código-fonte.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crossDomain, domains, entities, flows, lifecycles, sources, visibility } from "./model.mjs";
import { CANVAS, CODE, CSS_V2, FLOW_SCRIPT, kindStyle, STATUS_KIND, T, UI } from "./theme.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "Docs", "data-model");
const SCHEMA = path.join(OUT, "schema.sql");

// ---------------------------------------------------------------- schema.sql

function parseSchema(sql) {
  const tables = {};
  for (const m of sql.matchAll(/CREATE TABLE public\.(\w+) \(\n([\s\S]*?)\n\)/g)) {
    const columns = {};
    for (const raw of m[2].split("\n")) {
      const line = raw.trim().replace(/,$/, "");
      if (!line || /^CONSTRAINT\b/.test(line)) continue;
      const c = line.match(/^"?(\w+)"? (.+)$/);
      if (!c) continue;
      const type = c[2].replace(/\s+(DEFAULT|NOT NULL|CONSTRAINT|GENERATED)\b.*$/, "");
      columns[c[1]] = { type, nullable: !/\bNOT NULL\b/.test(c[2]) };
    }
    tables[m[1]] = { columns };
  }
  const fks = [];
  for (const m of sql.matchAll(/ALTER TABLE ONLY public\.(\w+)\s+ADD CONSTRAINT (\w+) FOREIGN KEY \(([^)]*)\) REFERENCES public\.(\w+)\(([^)]*)\)/g)) {
    fks.push({ key: `${m[1]}(${m[3]})->${m[4]}`, name: m[2], from: m[1], cols: m[3], to: m[4], toCols: m[5] });
  }
  return { tables, fks };
}

// ---------------------------------------------------------------- validação

function validate(schema) {
  const errors = [];
  const owner = {};
  for (const d of domains) {
    for (const t of d.tables) {
      if (owner[t]) errors.push(`Tabela ${t} está em dois domínios (${owner[t]} e ${d.id}).`);
      owner[t] = d.id;
      if (!schema.tables[t]) errors.push(`Tabela ${t} (domínio ${d.id}) não existe mais no schema.sql.`);
    }
  }
  for (const t of Object.keys(schema.tables)) {
    if (!owner[t]) errors.push(`Tabela nova sem domínio: ${t}. Adicione-a a um domínio em scripts/data-model/model.mjs.`);
    if (!entities[t]) errors.push(`Tabela ${t} sem descrição de negócio em entities (model.mjs).`);
  }
  for (const [t, e] of Object.entries(entities)) {
    const cols = schema.tables[t]?.columns;
    if (!cols) continue;
    for (const [f] of e.fields) if (!cols[f]) errors.push(`Coluna ${t}.${f} citada no diagrama não existe mais no schema.sql.`);
  }
  const documented = new Set();
  for (const d of domains) {
    for (const r of d.relationships) {
      if (r.kind === "explicit") {
        documented.add(r.key);
        if (!schema.fks.some((f) => f.key === r.key)) errors.push(`FK documentada não existe mais: ${r.key} (domínio ${d.id}).`);
      } else {
        const file = path.join(ROOT, r.evidence.file);
        if (!existsSync(file)) errors.push(`Evidência sumiu: ${r.evidence.file} (inferido ${r.from} → ${r.to}).`);
        else if (!readFileSync(file, "utf8").includes(r.evidence.pattern)) errors.push(`Evidência não encontrada em ${r.evidence.file}: "${r.evidence.pattern}" (inferido ${r.from} → ${r.to}). Revise se o relacionamento ainda existe.`);
      }
    }
  }
  for (const f of schema.fks) if (!documented.has(f.key)) errors.push(`FK nova não documentada: ${f.key} (${f.name}). Adicione-a às relationships do domínio de ${f.from}.`);
  errors.push(...validateLineage(schema));
  errors.push(...validateDomainExtras(schema));
  return errors;
}

const VIS_KINDS = ["user", "masked", "reviewer", "never"];

/** Ciclo de vida e visibilidade: estados conferidos contra o CHECK do schema, colunas contra o diagrama e evidências no código. */
function validateDomainExtras(schema) {
  const errors = [];
  const cache = new Map();
  const has = ([file, pattern], what) => {
    const full = path.join(ROOT, file);
    if (!cache.has(full)) cache.set(full, existsSync(full) ? readFileSync(full, "utf8") : null);
    const text = cache.get(full);
    if (text === null) errors.push(`Evidência sumiu: ${file} (${what}).`);
    else if (!text.includes(pattern)) errors.push(`Evidência não encontrada em ${file}: "${pattern}" (${what}).`);
  };
  for (const [id, lc] of Object.entries(lifecycles)) {
    if (!domains.some((d) => d.id === id)) errors.push(`Ciclo de vida de domínio inexistente: ${id}.`);
    const d = lc.diagram;
    const ids = new Set([...d.nodes.map((n) => n.id), ...(d.groups ?? []).map((g) => g.id)]);
    for (const e of d.edges) if (!ids.has(e.from) || !ids.has(e.to)) errors.push(`Ciclo ${id}: aresta ${e.from} → ${e.to} usa nó inexistente.`);
    lc.steps.forEach((st, i) => { if (typeof st !== "string" || !st.trim()) errors.push(`Ciclo ${id}: passo ${i + 1} vazio.`); });
    for (const n of d.nodes) {
      if (n.step !== undefined && !lc.steps[n.step - 1]) errors.push(`Ciclo ${id}: nó ${n.id} aponta passo ${n.step} inexistente.`);
      if (n.kind === "unused" && d.edges.some((e) => e.from === n.id || e.to === n.id)) errors.push(`Ciclo ${id}: ${n.id} está marcado como nunca usado, mas tem transição.`);
    }
    if (lc.checkColumn) {
      const [t, c] = lc.checkColumn.split(".");
      const m = new RegExp(`CONSTRAINT ${t}_${c}_check CHECK \\(([^\\n]*)`).exec(schema.raw);
      if (!m) errors.push(`Ciclo ${id}: CHECK de ${lc.checkColumn} não encontrado no schema.sql.`);
      else {
        const allowed = [...m[1].matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]);
        const drawn = d.nodes.filter((n) => n.value).map((n) => n.value);
        for (const v of drawn) if (!allowed.includes(v)) errors.push(`Ciclo ${id}: estado ${v} não existe no CHECK de ${lc.checkColumn}.`);
        for (const v of allowed) if (!drawn.includes(v)) errors.push(`Ciclo ${id}: estado ${v} do schema não aparece no diagrama (use kind "unused" se nada o usa).`);
      }
    }
    for (const ev of lc.evidence) has(ev, `ciclo ${id}`);
  }
  for (const [t, v] of Object.entries(visibility)) {
    if (!entities[t]) { errors.push(`Visibilidade de tabela inexistente: ${t}.`); continue; }
    const fields = new Set(entities[t].fields.map((f) => f[0]));
    const seen = new Set();
    for (const k of VIS_KINDS) {
      for (const c of v[k] ?? []) {
        if (!fields.has(c)) errors.push(`Visibilidade ${t}.${c}: a coluna não está em entities.fields.`);
        if (seen.has(c)) errors.push(`Visibilidade ${t}.${c} está em duas categorias.`);
        seen.add(c);
      }
    }
    for (const ev of v.evidence) has(ev, `visibilidade ${t}`);
  }
  return errors;
}

/** Origem dos dados: fontes, fluxos, colunas de destino e evidências precisam existir. */
function validateLineage(schema) {
  const errors = [];
  const cache = new Map();
  const has = (ev, what) => {
    const file = path.join(ROOT, ev.file);
    if (!cache.has(file)) cache.set(file, existsSync(file) ? readFileSync(file, "utf8") : null);
    const text = cache.get(file);
    if (text === null) errors.push(`Evidência sumiu: ${ev.file} (${what}).`);
    else if (!text.includes(ev.pattern)) errors.push(`Evidência não encontrada em ${ev.file}: "${ev.pattern}" (${what}). Revise se o fluxo ainda faz isso.`);
  };
  const byId = Object.fromEntries(sources.map((s) => [s.id, s]));
  for (const s of sources) {
    has(s.evidence, `fonte ${s.id}`);
    for (const fld of s.fields ?? []) has({ file: s.client, pattern: fld.evidence }, `campo ${s.id}.${fld.label}`);
  }
  const fieldOk = (src, id) => byId[src]?.fields?.some((x) => x.id === id);
  for (const f of flows) {
    for (const s of f.sources) if (!byId[s]) errors.push(`Fluxo ${f.id} cita fonte desconhecida: ${s}.`);
    for (const t of f.tables) if (!schema.tables[t]) errors.push(`Fluxo ${f.id} grava em tabela que não existe mais: ${t}.`);
    const nodeIds = new Set(f.diagram.nodes.map((n) => n.id));
    for (const e of f.diagram.edges) if (!nodeIds.has(e.from) || !nodeIds.has(e.to)) errors.push(`Fluxo ${f.id}: aresta ${e.from} → ${e.to} usa nó inexistente.`);
    f.steps.forEach((st, i) => {
      if (typeof st !== "string" || !st.trim()) errors.push(`Fluxo ${f.id}: passo ${i + 1} vazio.`);
    });
    for (const n of f.diagram.nodes) if (n.step !== undefined && !f.steps[n.step - 1]) errors.push(`Fluxo ${f.id}: nó ${n.id} aponta passo ${n.step} inexistente.`);
    const targets = new Set();
    for (const m of f.mappings) {
      if (!byId[m.source]) errors.push(`Fluxo ${f.id}: mapeamento com fonte desconhecida ${m.source}.`);
      for (const id of m.fields) if (!fieldOk(m.source, id)) errors.push(`Fluxo ${f.id}: campo ${m.source}.${id} não está em sources[].fields.`);
      if (!f.steps[m.step - 1]) errors.push(`Fluxo ${f.id}: ${m.to} aponta passo ${m.step} inexistente.`);
      if (m.chip.length > 14) errors.push(`Fluxo ${f.id}: chip "${m.chip}" passa de 14 caracteres.`);
      const key = `${m.source}|${m.to}`;
      if (targets.has(key)) errors.push(`Fluxo ${f.id}: ${m.to} tem dois mapeamentos de ${m.source}; junte os campos num só.`);
      targets.add(key);
      const [t, c] = m.to.split(".");
      if (!schema.tables[t]?.columns[c]) errors.push(`Fluxo ${f.id}: coluna de destino ${m.to} não existe no schema.sql.`);
      else if (!f.tables.includes(t)) errors.push(`Fluxo ${f.id}: ${m.to} não está em tables do fluxo.`);
      has(m.evidence, `${f.id}: ${m.fields.join("+")} → ${m.to}`);
    }
    for (const d of f.discarded) {
      if (!byId[d.source]) errors.push(`Fluxo ${f.id}: descarte com fonte desconhecida ${d.source}.`);
      for (const id of d.fields) if (!fieldOk(d.source, id)) errors.push(`Fluxo ${f.id}: campo descartado ${d.source}.${id} não está em sources[].fields.`);
      has(d.evidence, `${f.id}: descarte de ${d.api}`);
    }
  }
  return errors;
}

// ---------------------------------------------------------------- SVG

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const HEADER = 44;
const ROW = 18;
const ANCHOR_H = 48;
/** Faixa "Outros domínios" no topo de todo diagrama de domínio: as âncoras (tabelas de outro domínio) ficam sempre aqui. */
const BAND = { y: 18, h: 86 };

function boxOf(id, layout) {
  const e = entities[id];
  const h = layout.anchor ? ANCHOR_H : HEADER + e.fields.length * ROW + 12;
  return { x: layout.x, y: layout.y, w: layout.w, h };
}

/** Faixa de cabeçalho com cantos superiores arredondados (raio r). */
function headerBand(b, h, fill, r = 10) {
  return `<path d="M ${b.x + 0.75},${b.y + h} V ${b.y + r} Q ${b.x + 0.75},${b.y + 0.75} ${b.x + r},${b.y + 0.75} H ${b.x + b.w - r} Q ${b.x + b.w - 0.75},${b.y + 0.75} ${b.x + b.w - 0.75},${b.y + r} V ${b.y + h} Z" fill="${fill}"/>`;
}

const visOf = (t, col) => VIS_KINDS.find((k) => visibility[t]?.[k]?.includes(col)) ?? null;

/** Marcador de quem vê a coluna: cheio = vê, anel = máscara, fúcsia = só revisor, anel cortado = nunca sai da API. */
function visMark(cx, cy, kind) {
  if (!kind) return "";
  const r = 3.5;
  if (kind === "user") return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${T.vis.user}"/>`;
  if (kind === "reviewer") return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${T.vis.reviewer}"/>`;
  if (kind === "masked") return `<circle cx="${cx}" cy="${cy}" r="${r - 0.75}" fill="${T.surface}" stroke="${T.vis.user}" stroke-width="1.5"/>`;
  return `<circle cx="${cx}" cy="${cy}" r="${r - 0.75}" fill="${T.surface}" stroke="${T.vis.never}" stroke-width="1.5"/><line x1="${cx - 3.5}" y1="${cy + 3.5}" x2="${cx + 3.5}" y2="${cy - 3.5}" stroke="${T.vis.never}" stroke-width="1.5"/>`;
}

function entitySvg(id, layout, focal) {
  const e = entities[id];
  const b = boxOf(id, layout);
  const out = [];
  if (layout.anchor) {
    const k = T.discard;
    out.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10" fill="${k.bg}" stroke="${k.bd}" stroke-width="1.5" stroke-dasharray="${k.dash}"/>`);
    out.push(`<text x="${b.x + 16}" y="${b.y + 18}" fill="${T.subtle}" font-size="9" font-family="${CODE}">${esc(id)} · outro domínio</text>`);
    out.push(`<text x="${b.x + 16}" y="${b.y + 36}" fill="${T.ink}" font-size="13" font-weight="650" font-family="${UI}">${esc(e.name)}</text>`);
    return out.join("\n");
  }
  const k = T.store;
  const dash = layout.isolated ? ` stroke-dasharray="2,3"` : "";
  out.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10" fill="${T.surface}" stroke="${focal ? k.c : k.bd}" stroke-width="${focal ? 2 : 1.5}"${dash}/>`);
  out.push(headerBand(b, HEADER, k.bg));
  out.push(`<line x1="${b.x}" y1="${b.y + HEADER}" x2="${b.x + b.w}" y2="${b.y + HEADER}" stroke="${k.bd}" stroke-width="1"/>`);
  out.push(`<text x="${b.x + 16}" y="${b.y + 17}" fill="${k.c}" font-size="9" font-weight="700" font-family="${CODE}">${esc(id)}${focal ? " · central" : ""}</text>`);
  out.push(`<text x="${b.x + 16}" y="${b.y + 35}" fill="${T.ink}" font-size="13" font-weight="650" font-family="${UI}">${esc(e.name)}</text>`);
  e.fields.forEach(([name, type, mark], i) => {
    const y = b.y + HEADER + 16 + i * ROW;
    const prefix = mark === "pk" ? "# " : mark === "fk" ? "→ " : mark === "ref" ? "~ " : "";
    out.push(visMark(b.x + 9, y - 3.5, visOf(id, name)));
    out.push(`<text x="${b.x + 16}" y="${y}" fill="${T.text}" font-size="10" font-weight="${mark === "pk" || mark === "fk" ? 600 : 400}" font-family="${CODE}">${esc(prefix + name)}</text>`);
    out.push(`<text x="${b.x + b.w - 16}" y="${y}" fill="${T.subtle}" font-size="10" font-family="${CODE}" text-anchor="end">${esc(type)}</text>`);
  });
  return out.join("\n");
}

function port(b, side, at) {
  if (side === "left") return [b.x, at];
  if (side === "right") return [b.x + b.w, at];
  if (side === "top") return [at, b.y];
  return [at, b.y + b.h];
}

const horizontal = (s) => s === "left" || s === "right";

function route(p1, s1, p2, s2, via, self) {
  if (self !== undefined) return [p1, [p1[0], self], [p2[0], self], p2];
  if (horizontal(s1) && horizontal(s2)) {
    if (p1[1] === p2[1]) return [p1, p2];
    const mx = via ?? (p1[0] + p2[0]) / 2;
    return [p1, [mx, p1[1]], [mx, p2[1]], p2];
  }
  if (!horizontal(s1) && !horizontal(s2)) {
    if (p1[0] === p2[0]) return [p1, p2];
    const my = via ?? (p1[1] + p2[1]) / 2;
    return [p1, [p1[0], my], [p2[0], my], p2];
  }
  if (horizontal(s1)) return [p1, [p2[0], p1[1]], p2];
  return [p1, [p1[0], p2[1]], p2];
}

function roundedPath(pts, r = 8) {
  let d = `M ${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1];
    const [cx, cy] = pts[i];
    const [nx, ny] = pts[i + 1];
    const inLen = Math.hypot(cx - px, cy - py);
    const outLen = Math.hypot(nx - cx, ny - cy);
    const rr = Math.min(r, inLen / 2, outLen / 2);
    const ax = cx - ((cx - px) / inLen) * rr;
    const ay = cy - ((cy - py) / inLen) * rr;
    const bx = cx + ((nx - cx) / outLen) * rr;
    const by = cy + ((ny - cy) / outLen) * rr;
    d += ` L ${ax},${ay} Q ${cx},${cy} ${bx},${by}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L ${last[0]},${last[1]}`;
}

/** Cardinalidade (1, N, 0..1) junto da ponta da linha. */
function badge(x, y, text) {
  const w = text.length * 6.4 + 6;
  return `<rect x="${x - w / 2}" y="${y - 7}" width="${w}" height="13" rx="3" fill="${CANVAS}"/>\n<text x="${x}" y="${y + 3.5}" fill="${T.muted}" font-size="10" font-weight="700" font-family="${CODE}" text-anchor="middle">${esc(text)}</text>`;
}

function along(a, b, dist) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [a[0] + ((b[0] - a[0]) / len) * dist, a[1] + ((b[1] - a[1]) / len) * dist];
}

function edgeLabel(pts, text, color = T.subtle) {
  let best = 0;
  let bestLen = -1;
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (len > bestLen) { bestLen = len; best = i; }
  }
  const [a, b] = [pts[best], pts[best + 1]];
  const w = Math.round(text.length * 6.2 + 12);
  if (a[1] === b[1]) {
    const cx = (a[0] + b[0]) / 2;
    const y = a[1] - 8 - 14;
    return `<rect x="${cx - w / 2}" y="${y}" width="${w}" height="14" rx="3" fill="${CANVAS}"/>\n<text x="${cx}" y="${y + 10}" fill="${color}" font-size="8.5" font-weight="700" font-family="${UI}" letter-spacing="0.08em" text-anchor="middle">${esc(text)}</text>`;
  }
  const cy = (a[1] + b[1]) / 2;
  const x = a[0] + 8;
  return `<rect x="${x}" y="${cy - 7}" width="${w}" height="14" rx="3" fill="${CANVAS}"/>\n<text x="${x + 6}" y="${cy + 3}" fill="${color}" font-size="8.5" font-weight="700" font-family="${UI}" letter-spacing="0.08em">${esc(text)}</text>`;
}

/** Diagrama denso (ER, mapeamento): nunca menor que o viewBox (rola no celular) e cresce até 1,28x no cartão largo. */
const denseStyle = (width) => `width:100%;min-width:${width}px;max-width:${Math.round(width * 1.28)}px`;

function svgOpen(slug, width, height, title, desc) {
  return `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="${slug}-title ${slug}-desc" style="${denseStyle(width)}">
<title id="${slug}-title">${esc(title)}</title>
<desc id="${slug}-desc">${esc(desc)}</desc>
<rect width="100%" height="100%" fill="${CANVAS}"/>`;
}

/** FK explícita: linha contínua cinza. Relação inferida no código: tracejada laranja (alert). */
function edgeSvg(boxes, e) {
  const [fid, fside, fat] = e.from;
  const [tid, tside, tat] = e.to;
  const p1 = port(boxes[fid], fside, fat);
  const p2 = port(boxes[tid], tside, tat);
  const pts = route(p1, fside, p2, tside, e.via, e.self);
  const stroke = e.inferred ? T.alert.c : T.wire;
  const dash = e.inferred ? ` stroke-dasharray="5,4"` : "";
  const parts = { line: `<path d="${roundedPath(pts)}" fill="none" stroke="${stroke}" stroke-width="1.5"${dash}/>`, marks: [] };
  if (e.card) {
    // Distância da borda: metade da largura do badge + folga em trechos horizontais; 14px nos verticais.
    const gap = (q, r, text) => (q[1] === r[1] ? (text.length * 6.4 + 6) / 2 + 6 : 14);
    const n = pts.length;
    const a = along(pts[0], pts[1], gap(pts[0], pts[1], e.card[0]));
    const b = along(pts[n - 1], pts[n - 2], gap(pts[n - 1], pts[n - 2], e.card[1]));
    parts.marks.push(badge(a[0], a[1], e.card[0]), badge(b[0], b[1], e.card[1]));
  }
  if (e.label) parts.marks.push(edgeLabel(pts, e.label, e.inferred ? T.alert.c : T.subtle));
  return parts;
}

function domainSvg(d) {
  const slug = d.id;
  const boxes = Object.fromEntries(Object.entries(d.entities).map(([id, l]) => [id, boxOf(id, l)]));
  const edges = d.edges.map((e) => edgeSvg(boxes, e));
  return [
    svgOpen(slug, d.width, d.height, `Domínio ${d.name}`, `Entidades do domínio ${d.name}, seus atributos relevantes e relacionamentos com cardinalidade.`),
    `<rect x="20" y="${BAND.y}" width="${d.width - 40}" height="${BAND.h}" rx="10" fill="#f1f5f9"/>
<text x="${d.width - 36}" y="${BAND.y + 16}" fill="${T.subtle}" font-size="9" font-weight="700" font-family="${UI}" letter-spacing="0.08em" text-anchor="end">OUTROS DOMÍNIOS · REFERÊNCIA</text>`,
    ...edges.map((e) => e.line),
    ...edges.flatMap((e) => e.marks),
    ...Object.entries(d.entities).map(([id, l]) => entitySvg(id, l, id === d.focal)),
    "</svg>",
  ].join("\n");
}

/** Caixa de domínio (índigo): usada no mapa de relações entre domínios. */
function domainBox(b, d, focal, tag) {
  const k = T.domain;
  return `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10" fill="${focal ? k.bg : T.surface}" stroke="${focal ? k.c : k.bd}" stroke-width="${focal ? 2 : 1.5}"/>
<text x="${b.x + 16}" y="${b.y + 22}" fill="${k.c}" font-size="9" font-weight="700" font-family="${UI}" letter-spacing="0.08em">${esc(tag)}</text>
<text x="${b.x + 16}" y="${b.y + 44}" fill="${T.ink}" font-size="14" font-weight="650" font-family="${UI}">${esc(d.name)}</text>`;
}

function crossDomainSvg() {
  const W = 220;
  const H = 64;
  const byId = Object.fromEntries(domains.map((d) => [d.id, d]));
  const boxes = Object.fromEntries(Object.entries(crossDomain.nodes).map(([id, p]) => [id, { x: p.x, y: p.y, w: W, h: H }]));
  const edges = crossDomain.edges.map((e) => edgeSvg(boxes, e));
  const nodes = Object.entries(boxes).map(([id, b]) => {
    const focal = id === crossDomain.focal;
    return `<a href="dominios/${id}.html">\n${domainBox(b, byId[id], focal, `DOMÍNIO · ${byId[id].tables.length} TABELAS`)}\n</a>`;
  });
  return [
    svgOpen("relacoes-dominios", crossDomain.width, crossDomain.height - 36, "Relacionamentos entre domínios", "Os sete domínios de dados e as ligações entre eles, distinguindo chaves estrangeiras explícitas de relacionamentos inferidos no código."),
    ...edges.map((e) => e.line),
    ...nodes,
    "</svg>",
  ].join("\n");
}

function globalMapSvg() {
  const cols = [40, 280, 520, 760];
  const W = 220;
  const order = [["escritorios", "identidade", "oab", "plataforma"], ["coleta", "prazos", "representacao"]];
  const byId = Object.fromEntries(domains.map((d) => [d.id, d]));
  const k = T.domain;
  const out = [];
  let y = 40;
  for (const row of order) {
    let rowH = 0;
    row.forEach((id, i) => {
      const d = byId[id];
      const focal = id === "prazos";
      const x = cols[i];
      const h = 56 + d.tables.length * 36 + 4;
      rowH = Math.max(rowH, h);
      out.push(`<a href="dominios/${id}.html">`);
      out.push(`<rect x="${x}" y="${y}" width="${W}" height="${h}" rx="10" fill="${T.surface}" stroke="${focal ? k.c : k.bd}" stroke-width="${focal ? 2 : 1.5}"/>`);
      out.push(headerBand({ x, y, w: W }, 52, k.bg));
      out.push(`<text x="${x + 16}" y="${y + 20}" fill="${k.c}" font-size="9" font-weight="700" font-family="${UI}" letter-spacing="0.08em">DOMÍNIO${focal ? " · NÚCLEO" : ""}</text>`);
      out.push(`<text x="${x + 16}" y="${y + 40}" fill="${T.ink}" font-size="14" font-weight="650" font-family="${UI}">${esc(d.name)}</text>`);
      out.push(`<line x1="${x}" y1="${y + 52}" x2="${x + W}" y2="${y + 52}" stroke="${k.bd}" stroke-width="1"/>`);
      d.tables.forEach((t, j) => {
        const ty = y + 56 + j * 36;
        out.push(`<text x="${x + 16}" y="${ty + 16}" fill="${T.ink}" font-size="12" font-weight="600" font-family="${UI}">${esc(entities[t].name)}</text>`);
        out.push(`<text x="${x + 16}" y="${ty + 30}" fill="${T.subtle}" font-size="10" font-family="${CODE}">${esc(t)}</text>`);
      });
      out.push(`</a>`);
    });
    y += rowH + 32;
  }
  const height = y - 32 + 40;
  return [
    svgOpen("visao-global", 1000, height, "Mapa global de dados", "As 28 tabelas do sistema agrupadas nos sete domínios de negócio, com nome em português e nome técnico."),
    ...out,
    "</svg>",
  ].join("\n");
}

// ---------------------------------------------------------------- pipeline (origem dos dados, tema v2)

const P = { w: 232, h: 104, colPitch: 296, rowPitch: 216, x0: 28, y0: 32 };
const KIND = {
  source: T.source, step: T.step, store: T.store, discard: T.discard,
  state: { ...T.store, tag: "ESTADO" },
  review: { ...T.alert, tag: "AGUARDA" },
  final: T.final,
  unused: { ...T.discard, tag: "NUNCA USADO" },
  other: { ...T.discard, tag: "OUTRO DOMÍNIO" },
};
/** Porta num lado da caixa, deslocada a partir do centro. */
const sidePoint = (b, side, off = 0) =>
  side === "left" ? [b.x, b.y + b.h / 2 + off] : side === "right" ? [b.x + b.w, b.y + b.h / 2 + off] : side === "top" ? [b.x + b.w / 2 + off, b.y] : [b.x + b.w / 2 + off, b.y + b.h];
/** Tipo do nó que carrega o número do passo: dá a cor do passo na lista, nos selos e na tabela de evidências. */
const kindOfStep = (flow, step) => flow.diagram.nodes.find((n) => n.step === step)?.kind ?? "step";

function pipeLabel(pts, text) {
  let best = 0;
  let bestLen = -1;
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (len > bestLen) { bestLen = len; best = i; }
  }
  const [a, b] = [pts[best], pts[best + 1]];
  const w = Math.round(text.length * 7.6 + 14);
  const t = (x, y, anchor) => `<text x="${x}" y="${y}" fill="${T.subtle}" font-size="11" font-weight="700" font-family="${UI}" letter-spacing="0.06em"${anchor ? ` text-anchor="${anchor}"` : ""}>${esc(text)}</text>`;
  if (a[1] === b[1]) {
    const cx = (a[0] + b[0]) / 2;
    const y = a[1] - 8 - 18;
    return `<rect x="${cx - w / 2}" y="${y}" width="${w}" height="18" rx="4" fill="${CANVAS}"/>\n${t(cx, y + 13, "middle")}`;
  }
  const cy = (a[1] + b[1]) / 2;
  const x = a[0] + 10;
  return `<rect x="${x}" y="${cy - 9}" width="${w}" height="18" rx="4" fill="${CANVAS}"/>\n${t(x + 7, cy + 4)}`;
}

function pipelineSvg(flow) {
  const d = flow.diagram;
  // Geometria ajustável por diagrama (ciclos de vida usam colunas mais largas para caber os rótulos das transições).
  const g = { w: P.w, h: P.h, colPitch: d.colPitch ?? P.colPitch, rowPitch: d.rowPitch ?? P.rowPitch, x0: d.x0 ?? P.x0, y0: d.y0 ?? P.y0 };
  const bottom = d.bottom ?? g.y0;
  const rows = Math.max(...d.nodes.map((n) => n.row)) + 1;
  const width = g.x0 * 2 + d.cols * g.w + (d.cols - 1) * (g.colPitch - g.w);
  const height = g.y0 + rows * g.h + (rows - 1) * (g.rowPitch - g.h) + bottom;
  const at = (col, row) => ({ x: g.x0 + col * g.colPitch, y: g.y0 + row * g.rowPitch });
  const box = Object.fromEntries(d.nodes.map((n) => [n.id, { ...at(n.col, n.row), w: g.w, h: g.h, n }]));
  const groupSvg = [];
  for (const gr of d.groups ?? []) {
    const top = at(gr.col, gr.rows[0]);
    const bot = at(gr.col, gr.rows[1]);
    const b = { x: top.x - 14, y: top.y - 30, w: g.w + 28, h: bot.y + g.h + 14 - (top.y - 30), n: { row: gr.rows[0], col: gr.col } };
    box[gr.id] = b;
    groupSvg.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="14" fill="none" stroke="#cbd5e1" stroke-width="1.5" stroke-dasharray="6,4"/>
<text x="${b.x + 12}" y="${b.y + 18}" fill="${T.subtle}" font-size="9" font-weight="700" font-family="${UI}" letter-spacing="0.08em">${esc(gr.title)}</text>`);
  }
  const lines = [];
  const marks = [];
  for (const e of d.edges) {
    const a = box[e.from];
    const b = box[e.to];
    let pts;
    if (e.fs) pts = route(sidePoint(a, e.fs, e.fo ?? 0), e.fs, sidePoint(b, e.ts, e.tO ?? 0), e.ts, e.via);
    else if (a.n.row === b.n.row) pts = a.n.col < b.n.col ? [[a.x + a.w, a.y + a.h / 2], [b.x, b.y + b.h / 2]] : [[a.x, a.y + a.h / 2], [b.x + b.w, b.y + b.h / 2]];
    else if (a.n.col === b.n.col) pts = a.n.row < b.n.row ? [[a.x + a.w / 2, a.y + a.h], [b.x + b.w / 2, b.y]] : [[a.x + a.w / 2, a.y], [b.x + b.w / 2, b.y + b.h]];
    else {
      const start = [a.x + a.w, a.y + a.h / 2];
      const end = a.n.row < b.n.row ? [b.x + b.w / 2, b.y] : [b.x + b.w / 2, b.y + b.h];
      pts = [start, [end[0], start[1]], end];
    }
    const dash = e.dashed || e.code ? ` stroke-dasharray="5,4"` : "";
    const stroke = e.code ? T.alert.c : T.wire;
    lines.push(`<path d="${roundedPath(pts)}" fill="none" stroke="${stroke}" stroke-width="2"${dash} marker-end="url(#arrow-${flow.id}${e.code ? "-code" : ""})"/>`);
    if (e.label) marks.push(pipeLabel(pts, e.label));
  }
  const nodes = d.nodes.map((n) => {
    const b = box[n.id];
    const k = KIND[n.kind];
    return `<g class="node"${n.step ? ` data-step="${n.step}"` : ""}>
<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10" fill="${k.bg}" stroke="${n.focal ? k.c : k.bd}" stroke-width="${n.focal ? 2 : 1.5}"${k.dash ? ` stroke-dasharray="${k.dash}"` : ""}/>
<text x="${b.x + 18}" y="${b.y + 30}" fill="${k.c}" font-size="11" font-weight="700" font-family="${UI}" letter-spacing="0.08em">${esc(k.tag)}</text>
<text x="${b.x + 18}" y="${b.y + 58}" fill="${T.ink}" font-size="17" font-weight="650" font-family="${UI}">${esc(n.title)}</text>
<text x="${b.x + 18}" y="${b.y + 84}" fill="${T.muted}" font-size="${(n.sub ?? n.value).length > 22 ? 11 : 13}" font-family="${CODE}">${esc(n.sub ?? n.value)}</text>${n.step ? `\n${stepBadge(b.x + b.w - 22, b.y, n.step, 14, k.c)}` : ""}
</g>`;
  });
  const slug = `fluxo-${flow.id}`;
  return [
    `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="${slug}-title ${slug}-desc" style="max-width:${width}px">
<title id="${slug}-title">${esc(flow.name)}</title>
<desc id="${slug}-desc">${esc(flow.desc ?? `Caminho dos dados no fluxo ${flow.name}, da fonte externa até as tabelas onde são gravados.`)}</desc>
<defs><marker id="arrow-${flow.id}" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto" markerUnits="userSpaceOnUse"><polygon points="0 0, 10 4, 0 8" fill="${T.wire}"/></marker><marker id="arrow-${flow.id}-code" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto" markerUnits="userSpaceOnUse"><polygon points="0 0, 10 4, 0 8" fill="${T.alert.c}"/></marker></defs>
<rect width="100%" height="100%" fill="${CANVAS}"/>`,
    ...groupSvg,
    ...lines,
    ...marks,
    ...nodes,
    "</svg>",
  ].join("\n");
}

/** Círculo numerado do passo (mesmo número da lista ao lado do pipeline e dos selos do mapeamento). */
function stepBadge(cx, cy, n, r = 7, fill = T.ink) {
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${T.surface}" stroke-width="2"/><text x="${cx}" y="${cy + r * 0.36}" fill="#ffffff" font-size="${Math.round(r * 1.05)}" font-weight="700" font-family="${UI}" text-anchor="middle">${n}</text>`;
}

/** Selo "③ SHA-256": passo + transformação, acima da linha, perto da coluna de destino. */
function chipSvg(rightX, lineY, step, text, color) {
  const w = Math.round(24 + text.length * 6.6 + 10);
  const x = rightX - w;
  const y = lineY - 8 - 16;
  return `<rect x="${x}" y="${y}" width="${w}" height="16" rx="8" fill="${T.surface}" stroke="${T.border}" stroke-width="1"/>
${stepBadge(x + 9, y + 8, step, 6, color)}
<text x="${x + 21}" y="${y + 11.5}" fill="${T.ink}" font-size="9" font-weight="700" font-family="${CODE}" letter-spacing="0.06em">${esc(text)}</text>`;
}

/** Path ortogonal com cantos arredondados e pontes (hops) nos trechos horizontais que cruzam verticais de outras linhas. */
function pathWithHops(pts, verticals, r = 8) {
  const hopsOn = (a, b) => {
    if (a[1] !== b[1]) return [];
    const [x1, x2] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
    return verticals.filter((v) => v.x > x1 + 12 && v.x < x2 - 12 && a[1] > v.y1 + 0.5 && a[1] < v.y2 - 0.5).map((v) => v.x).sort((p, q) => p - q);
  };
  let d = `M ${pts[0][0]},${pts[0][1]}`;
  let cur = pts[0];
  const emitLine = (to, segStart, segEnd) => {
    for (const hx of hopsOn(segStart, segEnd)) {
      if (hx - 8 <= Math.min(cur[0], to[0]) || hx + 8 >= Math.max(cur[0], to[0])) continue;
      d += ` L ${hx - 8},${to[1]} A 8 8 0 0 1 ${hx + 8},${to[1]}`;
    }
    d += ` L ${to[0]},${to[1]}`;
    cur = to;
  };
  for (let i = 1; i < pts.length; i++) {
    const [px, py] = pts[i - 1];
    const [cx, cy] = pts[i];
    if (i === pts.length - 1) {
      emitLine([cx, cy], pts[i - 1], pts[i]);
      break;
    }
    const [nx, ny] = pts[i + 1];
    const inLen = Math.hypot(cx - px, cy - py);
    const outLen = Math.hypot(nx - cx, ny - cy);
    const rr = Math.min(r, inLen / 2, outLen / 2);
    const a = [cx - ((cx - px) / inLen) * rr, cy - ((cy - py) / inLen) * rr];
    emitLine(a, pts[i - 1], pts[i]);
    const b = [cx + ((nx - cx) / outLen) * rr, cy + ((ny - cy) / outLen) * rr];
    d += ` Q ${cx},${cy} ${b[0]},${b[1]}`;
    cur = b;
  }
  return d;
}

const shortType = (t) => t.replace("timestamp with time zone", "timestamptz").replace("character(2)", "char(2)").replace("text[]", "text[]");

/**
 * Diagrama "API → nossas tabelas" de um fluxo: tabela da API com todos os campos recebidos (gravado, lido e não
 * gravado, não usado) e as colunas de destino, ligadas campo a campo com o passo numerado e a transformação.
 */
function mappingSvg(flow, src, schema) {
  const M = { apiX: 40, apiW: 300, destX: 660, destW: 300, head: 56, row: 28, lane0: 360, lanePitch: 14, y0: 28 };
  const maps = flow.mappings.filter((m) => m.source === src.id);
  const dropped = new Set(flow.discarded.filter((d) => d.source === src.id).flatMap((d) => d.fields));
  const used = new Set(maps.flatMap((m) => m.fields));
  // Campo com várias saídas ganha uma linha mais alta: as portas ficam a 12px e todas dentro da própria linha.
  const outCount = (id) => maps.filter((m) => m.fields.includes(id)).length;
  const rowH = src.fields.map((f) => Math.max(M.row, outCount(f.id) * 12 + 8));
  const rowTop = rowH.map((_, i) => M.y0 + M.head + rowH.slice(0, i).reduce((a, b) => a + b, 0));
  const apiH = M.head + rowH.reduce((a, b) => a + b, 0) + 8;
  const fieldRow = Object.fromEntries(src.fields.map((f, i) => [f.id, i]));
  const rowCenter = (i) => rowTop[i] + rowH[i] / 2;

  // Ordena colunas (e tabelas) pela posição média dos campos de origem: menos cruzamentos.
  const meanRow = (m) => m.fields.reduce((n, id) => n + fieldRow[id], 0) / m.fields.length;
  const order = [];
  const cols = {};
  const sorted = [...maps].sort((a, b) => meanRow(a) - meanRow(b));
  for (const m of sorted) {
    const [t, c] = m.to.split(".");
    if (!cols[t]) { order.push(t); cols[t] = []; }
    cols[t].push(c);
  }
  const boxH = (t) => 44 + cols[t].length * M.row + 12;
  const destH = order.reduce((n, t) => n + boxH(t), 0) + M.row * (order.length - 1);
  // Linhas de destino ficam 14px fora da grade das linhas da API, para nenhum trecho horizontal coincidir.
  const congruent = (v) => v - ((((v - (M.y0 + 26)) % 28) + 28) % 28);
  let top = congruent(M.y0 + Math.max(0, (apiH - destH) / 2) + 27);
  if (top < 40) top += 28;
  const destBox = {};
  const destRowY = {};
  for (const t of order) {
    destBox[t] = { x: M.destX, y: top, w: M.destW, h: boxH(t) };
    cols[t].forEach((c, i) => (destRowY[`${t}.${c}`] = top + 44 + i * M.row + M.row / 2));
    top += boxH(t) + M.row;
  }
  const height = Math.max(M.y0 + apiH, top - M.row) + 36;
  const width = 1000;

  // Grupos = um por coluna de destino; faixas verticais (lanes) na ordem das colunas de destino.
  const groups = maps
    .map((m) => ({ m, yt: destRowY[m.to] }))
    .sort((a, b) => a.yt - b.yt)
    .map((g, i) => ({ ...g, lane: M.lane0 + i * M.lanePitch }));
  const portsOf = {};
  for (const g of groups) for (const id of g.m.fields) (portsOf[id] ??= []).push(g);
  const portY = (id, g) => {
    const list = portsOf[id];
    const n = list.length;
    const k = list.indexOf(g);
    return rowCenter(fieldRow[id]) + (k - (n - 1) / 2) * 12;
  };
  for (const g of groups) {
    g.ys = g.m.fields.map((id) => portY(id, g));
    g.y1 = Math.min(g.yt, ...g.ys);
    g.y2 = Math.max(g.yt, ...g.ys);
  }
  // Escolhe a ordem das faixas que minimiza cruzamentos (cada um vira uma ponte). Conflito grave: um ramal da API
  // (340 → faixa A) e a chegada de outra linha (faixa B → 660) quase na mesma altura com B à esquerda de A se sobrepõem.
  const cost = () => {
    let c = 0;
    for (const a of groups) {
      for (const b of groups) {
        if (a === b) continue;
        for (const ys of a.ys) {
          if (b.lane < a.lane && ys > b.y1 && ys < b.y2) c += 1;
          if (b.lane < a.lane && Math.abs(ys - b.yt) < 10) c += 100;
        }
        if (b.lane > a.lane && a.yt > b.y1 && a.yt < b.y2) c += 1;
      }
    }
    return c;
  };
  for (let improved = true, guard = 0; improved && guard < 50; guard++) {
    improved = false;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const before = cost();
        [groups[i].lane, groups[j].lane] = [groups[j].lane, groups[i].lane];
        if (cost() < before) improved = true;
        else [groups[i].lane, groups[j].lane] = [groups[j].lane, groups[i].lane];
      }
    }
  }
  const lines = [];
  const marks = [];
  const markerId = `arrow-${flow.id}-${src.id}`;
  for (const g of groups) {
    const others = groups.filter((o) => o !== g).map((o) => ({ x: o.lane, y1: o.y1, y2: o.y2 }));
    const right = M.apiX + M.apiW;
    if (g.ys.length === 1) {
      const ys = g.ys[0];
      const pts = ys === g.yt ? [[right, ys], [M.destX, g.yt]] : [[right, ys], [g.lane, ys], [g.lane, g.yt], [M.destX, g.yt]];
      lines.push(`<path d="${pathWithHops(pts, others)}" fill="none" stroke="${T.wire}" stroke-width="1.4" marker-end="url(#${markerId})"/>`);
    } else {
      // Vários campos formam a mesma coluna: ramais até um barramento vertical e uma única seta para a coluna.
      for (const ys of g.ys) {
        lines.push(`<path d="${pathWithHops([[right, ys], [g.lane, ys]], others)}" fill="none" stroke="${T.wire}" stroke-width="1.4"/>`);
        marks.push(`<circle cx="${g.lane}" cy="${ys}" r="3" fill="${T.wire}"/>`);
      }
      lines.push(`<path d="M ${g.lane},${g.y1} L ${g.lane},${g.y2}" fill="none" stroke="${T.wire}" stroke-width="1.4"/>`);
      lines.push(`<path d="${pathWithHops([[g.lane, g.yt], [M.destX, g.yt]], others)}" fill="none" stroke="${T.wire}" stroke-width="1.4" marker-end="url(#${markerId})"/>`);
    }
    marks.push(chipSvg(M.destX - 8, g.yt, g.m.step, g.m.chip, KIND[kindOfStep(flow, g.m.step)].c));
  }

  // Tabela da API
  const api = [];
  const ax = M.apiX;
  const ay = M.y0;
  api.push(`<rect x="${ax}" y="${ay}" width="${M.apiW}" height="${apiH}" rx="10" fill="${T.surface}" stroke="${T.source.bd}" stroke-width="1.5"/>`);
  api.push(`<path d="M ${ax + 0.5},${ay + M.head} V ${ay + 6} Q ${ax + 0.5},${ay + 0.5} ${ax + 6},${ay + 0.5} H ${ax + M.apiW - 6} Q ${ax + M.apiW - 0.5},${ay + 0.5} ${ax + M.apiW - 0.5},${ay + 6} V ${ay + M.head} Z" fill="${T.source.bg}"/>`);
  api.push(`<line x1="${ax}" y1="${ay + M.head}" x2="${ax + M.apiW}" y2="${ay + M.head}" stroke="${T.source.bd}" stroke-width="1"/>`);
  api.push(`<text x="${ax + 16}" y="${ay + 20}" fill="${T.source.c}" font-size="9" font-weight="700" font-family="${UI}" letter-spacing="0.08em">API EXTERNA · ${esc(src.name.toUpperCase())}</text>`);
  api.push(`<text x="${ax + 16}" y="${ay + 42}" fill="${T.ink}" font-size="15" font-weight="650" font-family="${UI}">${esc(src.record)}</text>`);
  api.push(`<text x="${ax + M.apiW - 16}" y="${ay + 42}" fill="${T.subtle}" font-size="10" font-family="${CODE}" text-anchor="end">${esc(src.recordPath)}</text>`);
  src.fields.forEach((f, i) => {
    const cy = rowCenter(i);
    if (i > 0) api.push(`<line x1="${ax + 12}" y1="${rowTop[i]}" x2="${ax + M.apiW - 12}" y2="${rowTop[i]}" stroke="${T.border}" stroke-width="1"/>`);
    if (used.has(f.id)) {
      api.push(`<text x="${ax + 16}" y="${cy + 3.5}" fill="${T.ink}" font-size="11.5" font-weight="600" font-family="${CODE}">${esc(f.label)}</text>`);
      api.push(`<text x="${ax + M.apiW - 16}" y="${cy + 3.5}" fill="${T.subtle}" font-size="10" font-family="${CODE}" text-anchor="end">${esc(f.type)}</text>`);
    } else if (dropped.has(f.id)) {
      api.push(`<text x="${ax + 16}" y="${cy + 3.5}" fill="${T.subtle}" font-size="11.5" font-family="${CODE}" text-decoration="line-through">${esc(f.label)}</text>`);
      api.push(`<text x="${ax + M.apiW - 16}" y="${cy + 3.5}" fill="${T.alert.c}" font-size="8" font-weight="700" font-family="${UI}" letter-spacing="0.06em" text-anchor="end">LIDO · NÃO GRAVA</text>`);
    } else {
      api.push(`<text x="${ax + 16}" y="${cy + 3.5}" fill="${T.subtle}" fill-opacity="0.6" font-size="11.5" font-family="${CODE}">${esc(f.label)}</text>`);
      api.push(`<text x="${ax + M.apiW - 16}" y="${cy + 3.5}" fill="${T.subtle}" fill-opacity="0.6" font-size="8" font-weight="700" font-family="${UI}" letter-spacing="0.06em" text-anchor="end">NÃO USADO</text>`);
    }
  });

  // Nossas tabelas (só as colunas que recebem dado desta API neste fluxo)
  const dest = order.map((t) => {
    const b = destBox[t];
    const out = [`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10" fill="${T.surface}" stroke="${T.store.bd}" stroke-width="1.5"/>`];
    out.push(`<path d="M ${b.x + 0.5},${b.y + 44} V ${b.y + 6} Q ${b.x + 0.5},${b.y + 0.5} ${b.x + 6},${b.y + 0.5} H ${b.x + b.w - 6} Q ${b.x + b.w - 0.5},${b.y + 0.5} ${b.x + b.w - 0.5},${b.y + 6} V ${b.y + 44} Z" fill="${T.store.bg}"/>`);
    out.push(`<line x1="${b.x}" y1="${b.y + 44}" x2="${b.x + b.w}" y2="${b.y + 44}" stroke="${T.store.bd}" stroke-width="1"/>`);
    out.push(`<text x="${b.x + 16}" y="${b.y + 17}" fill="${T.store.c}" font-size="10" font-weight="700" font-family="${CODE}">nossa tabela · ${esc(t)}</text>`);
    out.push(`<text x="${b.x + 16}" y="${b.y + 35}" fill="${T.ink}" font-size="14" font-weight="650" font-family="${UI}">${esc(entities[t].name)}</text>`);
    cols[t].forEach((c, i) => {
      const cy = b.y + 44 + i * M.row + M.row / 2;
      out.push(`<text x="${b.x + 16}" y="${cy + 3.5}" fill="${T.ink}" font-size="11.5" font-weight="600" font-family="${CODE}">${esc(c)}</text>`);
      out.push(`<text x="${b.x + b.w - 16}" y="${cy + 3.5}" fill="${T.subtle}" font-size="10" font-family="${CODE}" text-anchor="end">${esc(shortType(schema.tables[t].columns[c].type))}</text>`);
    });
    return out.join("\n");
  });

  const slug = `mapa-${src.id}-${flow.id}`;
  return [
    `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="${slug}-title ${slug}-desc" style="${denseStyle(width)}">
<title id="${slug}-title">${esc(`${src.name} → ${flow.name}`)}</title>
<desc id="${slug}-desc">${esc(`Campos recebidos do ${src.name} no fluxo ${flow.name} e as colunas das tabelas do sistema onde cada um é gravado, com o passo e a transformação.`)}</desc>
<defs><marker id="${markerId}" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="${T.subtle}"/></marker></defs>
<rect width="100%" height="100%" fill="${CANVAS}"/>`,
    ...lines,
    ...api,
    ...dest,
    ...marks,
    "</svg>",
  ].join("\n");
}

// ---------------------------------------------------------------- HTML

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const relTag = (inferred) => (inferred ? `<span class="tag inf">Inferido</span>` : `<span class="tag">FK explícita</span>`);

function relRows(d) {
  return d.relationships
    .map((r) => {
      if (r.kind === "explicit") {
        const m = r.key.match(/^(\w+)\(([^)]*)\)->(\w+)$/);
        return `<tr><td>${relTag(false)}</td><td><code>${esc(m[1])}(${esc(m[2])})</code> → <code>${esc(m[3])}</code></td><td><code>${esc(r.card)}</code></td><td>${esc(r.meaning)}</td><td>schema.sql</td></tr>`;
      }
      return `<tr><td>${relTag(true)}</td><td><code>${esc(r.from)}</code> → <code>${esc(r.to)}</code></td><td><code>${esc(r.card)}</code></td><td>${esc(r.meaning)}</td><td><code>${esc(r.evidence.file)}</code></td></tr>`;
    })
    .join("\n");
}

/** Colunas da tabela alimentadas por APIs externas, com link para o diagrama API → fluxo. */
function externalOrigin(table, up) {
  const byCol = new Map();
  for (const f of flows) {
    for (const m of f.mappings) {
      const [t, c] = m.to.split(".");
      if (t !== table) continue;
      const list = byCol.get(c) ?? new Map();
      list.set(`${m.source}|${f.id}`, { source: sources.find((s) => s.id === m.source).name, src: m.source, flow: f.id });
      byCol.set(c, list);
    }
  }
  if (byCol.size === 0) return `<span style="color:var(--subtle)">—</span>`;
  return [...byCol.entries()]
    .map(([c, l]) => `<span class="nowrap"><code>${esc(c)}</code> ← ${[...l.values()].map((v) => `<a href="${up}origem-dos-dados.html#api-${v.src}-${v.flow}">${esc(v.source)}</a>`).join(", ")}</span>`)
    .join("<br>");
}

/** Lista numerada ao lado do diagrama: número e nome na cor do nó que carrega o passo. */
function stepItems(steps, nodes) {
  return steps
    .map((text, j) => {
      const n = j + 1;
      const node = nodes.find((x) => x.step === n);
      return `<li data-step="${n}" ${kindStyle(KIND_CSS[node?.kind] ?? "step")}><span class="n">${n}</span><p>${node ? `<b class="who">${esc(node.title)}</b>` : ""}${esc(text)}</p></li>`;
    })
    .join("\n");
}
/** Tipo do nó → variável de cor CSS. */
const KIND_CSS = { source: "source", step: "step", store: "store", discard: "discard", state: "store", review: "alert", final: "final", unused: "discard", other: "discard" };

const swatch = (k, text, extra = "") => `<span class="lg"><span class="sw${k === "discard" ? " dash" : ""}" style="background:var(--${k}-bg);border-color:var(--${k})${extra}"></span>${text}</span>`;
const lineLegend = (text, dashed, color) => `<span class="lg"><span class="ln${dashed ? " dash" : ""}"${color ? ` style="border-top-color:var(--${color})"` : ""}></span>${text}</span>`;
const jumpLinks = (items) => items.map(([h, t]) => `<a href="${h}">${esc(t)}</a>`).join("");

const VIS_LEGEND = `<span class="lg"><span class="vm user"></span>O usuário do escritório vê</span><span class="lg"><span class="vm masked"></span>Vê só uma máscara</span><span class="lg"><span class="vm reviewer"></span>Só o revisor da plataforma</span><span class="lg"><span class="vm never"></span>Nunca sai da API</span><span class="lg" style="color:var(--subtle)">sem marca = não rastreado</span>`;
const ER_LEGEND_HTML = `<div class="legend-bar"><b>Como ler</b>${swatch("store", "Tabela do domínio")}${swatch("store", "Tabela central", ";border-width:2.5px")}${swatch("discard", "Outro domínio")}${lineLegend("FK explícita")}${lineLegend("Inferido no código", true, "alert")}<span class="lg"><code>#</code> PK</span><span class="lg"><code>→</code> FK</span><span class="lg"><code>~</code> referência sem FK</span><span class="lg"><code>1</code> <code>N</code> cardinalidade</span></div>
<div class="legend-bar" style="margin-top:10px"><b>Quem vê</b>${VIS_LEGEND}</div>`;

const LIFECYCLE_LEGEND = `<div class="legend-bar"><b>Como ler</b>${swatch("step", "Quem age")}${swatch("store", "Estado")}${swatch("alert", "Espera ou revisão")}${swatch("final", "Estado final")}${swatch("discard", "Nunca usado / outro domínio")}${lineLegend("Regra no banco")}${lineLegend("Só o código decide", true, "alert")}<span class="lg"><span class="dot">1</span>Passo (mesmo número da lista)</span></div>`;

function lifecycleSection(d) {
  const lc = lifecycles[d.id];
  if (!lc) return "";
  const flowLike = { id: `ciclo-${d.id}`, name: lc.title, diagram: lc.diagram, desc: `${lc.title}: estados de ${lc.subject} e as transições permitidas.` };
  const ev = lc.evidence.map(([f, p]) => `<li><code>${esc(f)}</code> — <code>${esc(p)}</code></li>`).join("");
  return `<section class="section" id="ciclo"><div class="section-head"><h2>${esc(lc.title)}</h2><code>${esc(lc.subject)}</code></div><p class="section-intro">${esc(lc.intro)} Passe o mouse num passo para destacá-lo no diagrama.</p>
${LIFECYCLE_LEGEND}
<article class="flow" id="fluxo-ciclo-${d.id}"><div class="flow-body"><div class="diagram-container">${pipelineSvg(flowLike)}</div><ol class="steps">${stepItems(lc.steps, lc.diagram.nodes)}</ol></div>
<details class="ev"><summary>Evidências no código</summary><ul class="notes">${ev}</ul></details></article></section>`;
}

/** Resumo de quem vê as colunas da tabela que aparecem no diagrama. */
function visCell(t) {
  const v = visibility[t];
  if (!v) return `<span style="color:var(--subtle)">não rastreado</span>`;
  const label = { user: "vê", masked: "máscara", reviewer: "só revisor", never: "nunca sai" };
  return `<div class="vis-chips">${VIS_KINDS.filter((k) => v[k]?.length).map((k) => `<span class="vis-chip" title="${esc(v[k].join(", "))}"><span class="vm ${k}"></span>${v[k].length} ${label[k]}</span>`).join("")}</div>`;
}

function domainPage(d, footer) {
  const entityRows = d.tables
    .map((t) => `<tr><td><code>${esc(t)}</code></td><td><b>${esc(entities[t].name)}</b></td><td>${esc(entities[t].meaning)}</td><td>${externalOrigin(t, "../")}</td><td>${visCell(t)}</td><td class="nowrap"><a href="../erd/?active=${encodeURIComponent(t)}">ver colunas</a></td></tr>`)
    .join("\n");
  const notes = d.notes?.length ? `<section class="section" id="observacoes"><div class="section-head"><h2>Observações</h2></div><div class="panel"><ul class="notes">${d.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div></section>` : "";
  const anchors = Object.entries(d.entities).filter(([, l]) => l.anchor).map(([id]) => `<code>${id}</code>`).join(", ");
  const explicit = d.relationships.filter((r) => r.kind === "explicit").length;
  const inferred = d.relationships.length - explicit;
  return pageV2({
    title: `${d.name} · Mapa de Dados`,
    eyebrow: `Domínio · ${plural(d.tables.length, "tabela", "tabelas")} · ${plural(explicit, "FK explícita", "FKs explícitas")} · ${plural(inferred, "relação inferida", "relações inferidas")}`,
    h1: d.name,
    lead: esc(d.summary),
    jump: jumpLinks([["#diagrama", "Diagrama"], ...(lifecycles[d.id] ? [["#ciclo", "Ciclo de vida"]] : []), ["#entidades", "Entidades"], ["#relacionamentos", "Relacionamentos"], ...(notes ? [["#observacoes", "Observações"]] : []), ["../erd/", "Liam ERD ↗"]]),
    current: d.id,
    depth: 1,
    body: `<section class="section" id="diagrama" style="margin-top:0"><div class="section-head"><h2>Diagrama do domínio</h2></div>
${ER_LEGEND_HTML}
<div class="panel"><div class="diagram-container">${domainSvg(d)}</div>
<p class="caption">O diagrama mostra os atributos relevantes; a lista completa de colunas e tipos está no Liam ERD. ${anchors ? `Na faixa cinza do topo ficam sempre as tabelas de outros domínios (${anchors}), só como referência. ` : ""}Para não cruzar linhas, algumas FKs aparecem só na tabela de relacionamentos, que é a lista completa.</p></div></section>
${lifecycleSection(d)}
<section class="section" id="entidades"><div class="section-head"><h2>Entidades</h2></div><p class="section-intro">Cada tabela do domínio com o nome de negócio, a coluna que recebe dado de uma API externa (quando existir) e quem vê as colunas do diagrama. Passe o mouse sobre um contador para ver as colunas.</p>
<div class="panel"><div class="table-wrap"><table><thead><tr><th>Tabela</th><th>Nome de negócio</th><th>Significado</th><th>Origem externa</th><th>Quem vê</th><th>Colunas</th></tr></thead><tbody>${entityRows}</tbody></table></div></div></section>
<section class="section" id="relacionamentos"><div class="section-head"><h2>Relacionamentos</h2></div><p class="section-intro">Cardinalidade lida como <b>origem : destino</b>. ${relTag(false)} existe no banco. ${relTag(true)} existe só no código, sem FK, e o arquivo indicado é a evidência.</p>
<div class="panel"><div class="table-wrap"><table><thead><tr><th>Tipo</th><th>Origem → destino</th><th>Card.</th><th>Significado</th><th>Evidência</th></tr></thead><tbody>${relRows(d)}</tbody></table></div></div></section>
${notes}`,
    footer,
  });
}

function conceptualPage(footer) {
  const byId = Object.fromEntries(domains.map((d) => [d.id, d]));
  const rows = crossDomain.edges
    .map((e) => `<tr><td>${relTag(e.inferred)}</td><td>${esc(byId[e.from[0]].name)} ↔ ${esc(byId[e.to[0]].name)}</td><td>${esc(e.summary)}</td></tr>`)
    .join("\n");
  return pageV2({
    title: "Visão conceitual · Mapa de Dados",
    eyebrow: "Diagramas conceituais",
    h1: "Visão conceitual do modelo de dados",
    lead: "Primeiro, o mapa de onde cada tabela mora. Depois, como os domínios dependem uns dos outros. Clique num domínio para abrir o diagrama dele.",
    jump: jumpLinks([["#mapa-global", "Mapa global"], ["#entre-dominios", "Relacionamentos entre domínios"]]),
    current: "conceitual",
    depth: 0,
    body: `<section class="section" id="mapa-global" style="margin-top:0"><div class="section-head"><h2>Mapa global</h2></div><p class="section-intro">As 28 tabelas agrupadas nos sete domínios de negócio, com o nome em português e o nome técnico. Prazos Processuais é o núcleo do produto.</p>
<div class="panel"><div class="diagram-container">${globalMapSvg()}</div></div></section>
<section class="section" id="entre-dominios"><div class="section-head"><h2>Relacionamentos entre domínios</h2></div><p class="section-intro">Quem depende de quem. Clique num domínio para abrir o diagrama dele.</p>
<div class="legend-bar"><b>Como ler</b>${swatch("domain", "Domínio")}${swatch("domain", "Domínio raiz (escritório)", ";border-width:2.5px")}${lineLegend("Há FK explícita")}${lineLegend("Só inferido no código", true, "alert")}</div>
<div class="panel"><div class="diagram-container">${crossDomainSvg()}</div></div>
<div class="panel"><div class="table-wrap"><table><thead><tr><th>Tipo</th><th>Domínios</th><th>O que liga</th></tr></thead><tbody>${rows}</tbody></table></div></div>
<p class="note">Quase todas as tabelas têm <code>tenant_id → tenants</code>. As exceções ficam acima do escritório: <code>identities</code>, <code>auth_tokens</code>, <code>signup_drafts</code>, as tabelas filhas de <code>oab_claims</code>, <code>platform_reviewers</code>, <code>profile_capabilities</code> (isolada pelo perfil) e <code>schema_migrations</code>. As FKs internas de cada domínio são compostas com <code>tenant_id</code>, como <code>(user_id, tenant_id) → users(id, tenant_id)</code>, o que impede apontar para um registro de outro escritório.</p></section>`,
    footer,
  });
}

/** Casca da página no tema v2: barra superior com abas, menu de domínios e faixa de título. */
function pageV2({ title, eyebrow, h1, lead, jump, current, depth, body, footer }) {
  const up = depth ? "../" : "";
  const tab = (href, text, key) => `<a href="${up}${href}"${current === key ? ' aria-current="page"' : ""}>${text}</a>`;
  const domainLinks = domains.map((d) => `<a href="${up}dominios/${d.id}.html">${esc(d.name)}</a>`).join("");
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<style>${CSS_V2(up)}</style>
</head>
<body>
<header class="topbar"><div class="wrap">
<a class="brand" href="${up}index.html"><span class="logo" aria-hidden="true">◆</span>Orion Jurídico <small>Mapa de Dados</small></a>
<nav class="tabs" aria-label="Seções">${tab("index.html", "Início", "index")}${tab("conceitual.html", "Visão conceitual", "conceitual")}${tab("origem-dos-dados.html", "Origem dos dados", "origem")}<div class="menu"><button type="button" aria-haspopup="true">Domínios</button><div class="menu-list">${domainLinks}</div></div><a href="${up}erd/">Liam ERD ↗</a></nav>
</div></header>
<section class="hero"><div class="wrap">
<p class="eyebrow">${esc(eyebrow)}</p>
<h1>${esc(h1)}</h1>
${lead ? `<p class="lead">${lead}</p>` : ""}
${jump ? `<nav class="jump" aria-label="Nesta página">${jump}</nav>` : ""}
</div></section>
<main><div class="wrap">
${body}
</div></main>
<footer><div class="wrap">${footer}</div></footer>
<script>${FLOW_SCRIPT}</script>
</body>
</html>
`;
}


function lineagePage(schema, footer) {
  const domainOf = Object.fromEntries(domains.flatMap((d) => d.tables.map((t) => [t, d.id])));
  const srcName = Object.fromEntries(sources.map((s) => [s.id, s.name]));

  const sourceCards = sources
    .map((s) => {
      const k = STATUS_KIND[s.status];
      const used = flows
        .filter((f) => f.sources.includes(s.id))
        .map((f) => `<a href="#fluxo-${f.id}">${esc(f.name)}</a>`)
        .join("");
      return `<article class="src" ${kindStyle(k)}><h3>${esc(s.name)} <span class="pill${k === "discard" ? " kind-dash" : ""}">${esc(s.status)}</span></h3><p>${esc(s.summary)}</p>${used ? `<div class="used">${used}</div>` : ""}<span class="host">${esc(s.host)}</span></article>`;
    })
    .join("\n");

  const flowLegend = `<div class="legend-bar"><b>Como ler</b>${swatch("source", "API externa")}${swatch("step", "Processamento")}${swatch("store", "Nossa tabela")}${swatch("discard", "Não grava nada")}<span class="lg"><span class="ln"></span>Dado segue</span><span class="lg"><span class="ln dash"></span>Consulta ou junção</span><span class="lg"><span class="dot">1</span>Passo (mesmo número da lista)</span></div>`;

  const flowSections = flows
    .map((f) => {
      const items = stepItems(f.steps, f.diagram.nodes);
      const runs = f.runsIn === "worker" ? "roda no worker" : "roda na API";
      return `<article class="flow" id="fluxo-${f.id}">
<div class="flow-head"><h3>${esc(f.name)}</h3><span class="pill" ${kindStyle("step")}>${runs}</span></div>
<p class="flow-trigger">${esc(f.trigger)}</p>
<div class="flow-body"><div class="diagram-container">${pipelineSvg(f)}</div><ol class="steps">${items}</ol></div>
</article>`;
    })
    .join("\n");

  const apiLegend = `<div class="legend-bar"><b>Como ler</b>${swatch("source", "Tabela da API")}${swatch("store", "Nossa tabela")}<span class="lg"><code>campo</code> gravado</span><span class="lg"><span class="strike">campo</span> lido, não gravado</span><span class="lg"><span class="faded">campo</span> não usado neste fluxo</span><span class="lg"><span class="dot">1</span>Passo do fluxo + transformação</span></div>`;

  const apiSections = sources
    .filter((s) => s.fields)
    .map((s) => {
      const parts = flows
        .filter((f) => f.mappings.some((m) => m.source === s.id))
        .map((f) => {
          const maps = f.mappings
            .filter((m) => m.source === s.id)
            .map((m) => {
              const [t, c] = m.to.split(".");
              const labels = m.fields.map((id) => s.fields.find((x) => x.id === id).label).join(" + ");
              return `<tr><td><span class="num" ${kindStyle(kindOfStep(f, m.step))}>${m.step}</span></td><td><code>${esc(labels)}</code></td><td>${esc(m.transform)}</td><td><a href="dominios/${domainOf[t]}.html"><code>${esc(t)}.${esc(c)}</code></a></td><td><code>${esc(m.evidence.file)}</code></td></tr>`;
            })
            .join("\n");
          const drops = f.discarded
            .filter((d) => d.source === s.id)
            .map((d) => `<tr><td></td><td><span class="strike">${esc(d.api)}</span></td><td>${esc(d.why)}</td><td><i>não gravado</i></td><td><code>${esc(d.evidence.file)}</code></td></tr>`)
            .join("\n");
          return `<article class="api-card" id="api-${s.id}-${f.id}">
<h3><span class="pill" ${kindStyle("source")}>${esc(s.name)}</span><span class="arrow">→</span>${esc(f.name)}<a href="#fluxo-${f.id}">ver os passos ↑</a></h3>
<div class="diagram-container">${mappingSvg(f, s, schema)}</div>
<details><summary>Detalhes e evidências no código</summary>
<div class="table-wrap"><table><thead><tr><th>Passo</th><th>Campo na API</th><th>O que acontece</th><th>Coluna</th><th>Evidência</th></tr></thead><tbody>${maps}${drops}</tbody></table></div>
</details>
</article>`;
        })
        .join("\n");
      return `<section class="section" id="api-${s.id}"><div class="section-head"><h2>Dados do ${esc(s.name)}</h2></div><p class="section-intro">${esc(s.summary)} À esquerda, todos os campos que a API devolve; à direita, as colunas onde cada um é gravado.</p>${apiLegend}${parts}</section>`;
    })
    .join("\n");

  const jump = [["#fontes", "Fontes"], ["#fluxos", "Fluxos numerados"], ...sources.filter((s) => s.fields).map((s) => [`#api-${s.id}`, `Dados do ${s.name}`]), ["regras-de-tratamento.md", "Regras de tratamento ↗"]]
    .map(([h, t]) => `<a href="${h}">${esc(t)}</a>`)
    .join("");

  return pageV2({
    title: "Origem dos dados · Mapa de Dados",
    eyebrow: "Linhagem · APIs externas → banco",
    h1: "Origem dos dados",
    lead: `De onde vêm os dados que o sistema guarda, por onde passam e em qual coluna terminam. As regras de cada passo (resposta parcial, sigilo, quando um resultado é mantido) estão explicadas com exemplos em <a href="regras-de-tratamento.md"><code>regras-de-tratamento.md</code></a>.`,
    jump,
    current: "origem",
    depth: 0,
    body: `<section class="section" id="fontes" style="margin-top:0"><div class="section-head"><h2>Fontes externas</h2></div><p class="section-intro">Cada serviço com que o sistema conversa, e se ele traz dados para o banco.</p><div class="sources">${sourceCards}</div></section>
<section class="section" id="fluxos"><div class="section-head"><h2>Fluxos numerados</h2></div><p class="section-intro">O caminho do dado em cada fluxo. Passe o mouse num passo da lista para destacá-lo no diagrama.</p>${flowLegend}
${flowSections}</section>
${apiSections}
<p class="note">Jurisprudência do TJDFT e o Laboratório não gravam dados, por isso não têm diagrama de mapeamento. ${esc(srcName.cna)} não está implementado e ${esc(srcName.resend)} só envia e-mails.</p>`,
    footer,
  });
}

function indexPage(schema, inferredCount, footer) {
  const stat = (k, n, label) => `<div class="stat" ${kindStyle(k)}><b>${n}</b><span>${label}</span></div>`;
  const start = [
    ["origem-dos-dados.html", "source", "Origem dos dados", "De onde vêm os dados do DJEN e do DataJud, os fluxos em passos numerados e em qual coluna cada campo é gravado.", "Ver fluxos e campos →"],
    ["conceitual.html", "domain", "Visão conceitual", "Mapa global das 28 tabelas por domínio e como os domínios dependem uns dos outros.", "Ver mapa →"],
    ["erd/", "store", "Diagrama técnico interativo", "Liam ERD com todas as tabelas, colunas, tipos, chaves e relacionamentos do schema.", "Abrir Liam ERD ↗"],
    ["regras-de-tratamento.md", "alert", "Regras de tratamento", "Resposta parcial, sigilo, quando um resultado guardado é mantido e quando um prazo fica pendente, com exemplos.", "Ler regras ↗"],
    ["COMO-REGENERAR.md", "step", "Como regenerar", "Procedimento para atualizar tudo depois de uma migration nova ou de uma integração alterada.", "npm run data-model ↗"],
  ]
    .map(([href, k, h, p, go]) => `<a class="card" href="${href}" ${kindStyle(k)}><h3>${esc(h)}</h3><p>${esc(p)}</p><span class="go">${esc(go)}</span></a>`)
    .join("\n");
  const domainCards = domains
    .map((d) => `<a class="card" href="dominios/${d.id}.html" ${kindStyle("domain")}><h3>${esc(d.name)}</h3><p>${esc(d.summary)}</p><div class="chips">${d.tables.map((t) => `<code>${esc(t)}</code>`).join("")}</div></a>`)
    .join("\n");
  return pageV2({
    title: "Mapa de Dados · Orion Jurídico",
    eyebrow: "Central de documentação · Modelo de dados",
    h1: "Mapa de Dados do Orion Jurídico",
    lead: "Engenharia reversa do modelo de dados como ele existe hoje, gerada a partir do schema real (pg_dump das migrations) e do código. Documenta o sistema atual, sem propor mudanças.",
    jump: jumpLinks([["#comece", "Comece por aqui"], ["#dominios", "Domínios"], ["#como-ler", "Como ler"]]),
    current: "index",
    depth: 0,
    body: `<div class="stats">${stat("domain", domains.length, "domínios")}${stat("store", Object.keys(schema.tables).length, "tabelas")}${stat("discard", schema.fks.length, "FKs explícitas")}${stat("alert", inferredCount, "relações inferidas no código")}</div>
<section class="section" id="comece"><div class="section-head"><h2>Comece por aqui</h2></div><div class="cards cards-5">${start}</div></section>
<section class="section" id="dominios"><div class="section-head"><h2>Domínios</h2></div><p class="section-intro">Cada domínio tem um diagrama ER com as tabelas, os atributos relevantes e os relacionamentos.</p><div class="cards">${domainCards}</div></section>
<section class="section" id="como-ler"><div class="section-head"><h2>Como ler</h2></div>
<div class="legend-bar"><b>Cores</b>${swatch("source", "API externa")}${swatch("step", "Processamento")}${swatch("store", "Nossa tabela")}${swatch("discard", "Não grava / outro domínio")}${swatch("alert", "Sigilo · inferido")}${swatch("domain", "Domínio")}</div>
<div class="panel"><ul class="notes">
<li>${relTag(false)} existe no banco como chave estrangeira. Linha contínua.</li>
<li>${relTag(true)} existe só no código (junção por número do processo, coluna sem FK, array de ids, referência polimórfica). Linha tracejada laranja, sempre com o arquivo de evidência.</li>
<li>Cardinalidade como <code>origem : destino</code> (ex.: <code>N : 1</code>). Ela vem de NOT NULL, UNIQUE e índices únicos do schema.</li>
<li>Nomes de negócio seguem o <code>GLOSSARY.md</code>. Os identificadores técnicos (tabelas e colunas) aparecem como estão no banco.</li>
</ul></div></section>`,
    footer,
  });
}

// ---------------------------------------------------------------- main

function main() {
  if (!existsSync(SCHEMA)) {
    console.error(`schema.sql não encontrado em ${path.relative(ROOT, SCHEMA)}. Rode: npm run data-model:schema`);
    process.exit(1);
  }
  const sql = readFileSync(SCHEMA, "utf8");
  const schema = parseSchema(sql);
  schema.raw = sql;
  const errors = validate(schema);
  if (errors.length) {
    console.error(`O modelo documentado divergiu do schema (${errors.length}):`);
    for (const e of errors) console.error(`  - ${e}`);
    console.error("Atualize scripts/data-model/model.mjs e rode de novo. Nada foi gravado.");
    process.exit(1);
  }
  const hash = createHash("sha256").update(sql).digest("hex").slice(0, 12);
  const footer = `Gerado por scripts/data-model/build-docs.mjs a partir de schema.sql (sha256 ${hash}). Não edite à mão.`;
  const inferredCount = domains.reduce((n, d) => n + d.relationships.filter((r) => r.kind === "inferred").length, 0);

  mkdirSync(path.join(OUT, "dominios"), { recursive: true });
  writeFileSync(path.join(OUT, "index.html"), indexPage(schema, inferredCount, footer));
  writeFileSync(path.join(OUT, "conceitual.html"), conceptualPage(footer));
  writeFileSync(path.join(OUT, "origem-dos-dados.html"), lineagePage(schema, footer));
  for (const d of domains) writeFileSync(path.join(OUT, "dominios", `${d.id}.html`), domainPage(d, footer));
  console.log(`Mapa de dados gerado: ${Object.keys(schema.tables).length} tabelas, ${schema.fks.length} FKs explícitas, ${inferredCount} relações inferidas, ${domains.length} domínios.`);
}

main();
