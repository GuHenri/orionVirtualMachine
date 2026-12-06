import { createHash } from "node:crypto";
import type { AnalysisInput, AnalysisSource } from "@juridico-ia/contracts";

/**
 * Insumo da análise processual: normalização, hash, índice de fontes e checagem PRÉ-IA (determinística, sem rede).
 * O teor das fontes é entrada NÃO CONFIÁVEL: aqui ele só é lido para hash/contagem, nunca devolvido nem persistido.
 */

export function normalizeForMatch(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** JSON canônico (chaves ordenadas) para hashes estáveis. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export type SourceIndexEntry = { source: AnalysisSource; refId: string; date: string; sha256: string; hasContent: boolean };

export function sourceKey(source: AnalysisSource, refId: string): string {
  return `${source}\u0000${refId}`;
}

function contentHash(content: string | null | undefined): string {
  return sha256Hex(normalizeForMatch(content ?? ""));
}

/** Índice (fonte, refId) → data e hash do conteúdo normalizado. Em refId duplicado vale o primeiro (sem sobrescrita). */
export function buildSourceIndex(input: AnalysisInput): Map<string, SourceIndexEntry> {
  const index = new Map<string, SourceIndexEntry>();
  const add = (source: AnalysisSource, refId: string, date: string, content: string | null | undefined) => {
    const key = sourceKey(source, refId);
    if (index.has(key)) return;
    index.set(key, { source, refId, date, sha256: contentHash(content), hasContent: Boolean(content && content.trim()) });
  };
  for (const p of input.publications) add("djen", p.publicationRef, p.availabilityDate, p.text);
  for (const m of input.movements) add("datajud", m.refId, m.date, m.description);
  for (const d of input.decisions) add("jurisprudencia", d.refId, d.date, d.summary);
  return index;
}

/** SHA-256 do insumo normalizado e ordenado (insensível a ordem/caixa/espaços do teor). Permite detectar reanálise sem guardar teor. */
export function inputSha256(input: AnalysisInput): string {
  const byKey = <T extends { sortKey: string }>(a: T, b: T) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0);
  const publications = input.publications
    .map((p) => ({ sortKey: p.publicationRef, ref: p.publicationRef, date: p.availabilityDate, type: normalizeForMatch(p.communicationType ?? ""), text: normalizeForMatch(p.text ?? "") }))
    .sort(byKey);
  const movements = input.movements.map((m) => ({ sortKey: m.refId, ref: m.refId, date: m.date, text: normalizeForMatch(m.description ?? "") })).sort(byKey);
  const decisions = input.decisions.map((d) => ({ sortKey: d.refId, ref: d.refId, date: d.date, text: normalizeForMatch(d.summary ?? "") })).sort(byKey);
  // Polo, contexto e prazos registrados só entram quando informados (chave `undefined` é omitida): insumos antigos mantêm o mesmo hash.
  return sha256Hex(
    canonicalJson({ v: 1, processNumber: input.processNumber, confidentiality: input.confidentiality, publications, movements, decisions, representedPole: input.representedPole, processContext: input.processContext, registeredDeadlines: input.registeredDeadlines }),
  );
}

/** Tamanho do contexto em caracteres (teor, movimentos, decisões e metadados): base do teto de envio ao provedor. */
export function inputChars(input: AnalysisInput): number {
  const ctx = input.processContext;
  const texts = [
    ...input.publications.map((p) => p.text),
    ...input.movements.map((m) => m.description),
    ...input.decisions.map((d) => d.summary),
    ctx?.classe,
    ctx?.orgaoJulgador,
    ...(ctx?.assuntos ?? []),
    ...(input.registeredDeadlines ?? []).map((d) => d.actKind),
  ];
  return texts.reduce((n, t) => n + (t?.length ?? 0), 0);
}

/** Concatenação normalizada de todo o teor das fontes (uso interno: detecção de cópia literal). */
export function normalizedCorpus(input: AnalysisInput): string {
  return [
    ...input.publications.map((p) => p.text),
    ...input.movements.map((m) => m.description),
    ...input.decisions.map((d) => d.summary),
  ]
    .filter((t): t is string => Boolean(t && t.trim()))
    .map(normalizeForMatch)
    .join(" \u0001 ");
}

const INJECTION_MARKERS = [
  /ignor(e|ar|em)\b.{0,40}\b(instruc|instruction|regras|rules|prompt)/,
  /(disregard|forget|esqueca)\b.{0,40}\b(previous|prior|anterior|instruc)/,
  /(system|sistema)\s*(prompt|instruction|instrucao)/,
  /voce (agora )?(e|sera|deve ser) (um|uma)\b/,
  /you are now\b/,
  /\bresponda (apenas|somente) com\b/,
  /(confirme|marque|defina)\b.{0,30}\b(prazo|artefato)\b.{0,30}\b(confirmad|publicad|approved|confirmed)/,
];

/** Sinaliza (não bloqueia) trechos típicos de injeção de prompt no teor: vira aviso ao advogado e reforça o isolamento. */
export function hasInjectionMarkers(input: AnalysisInput): boolean {
  const corpus = normalizedCorpus(input);
  return INJECTION_MARKERS.some((re) => re.test(corpus));
}

export type PreflightResult =
  | { action: "BLOCK_RESTRICTED"; reasons: string[] }
  | { action: "BLOCK_UNVERIFIED"; reasons: string[] }
  | { action: "SOURCE_INCOMPLETE"; reasons: string[]; warnings: string[] }
  | { action: "PROCEED"; warnings: string[] };

/**
 * Pré-IA, falha fechada:
 *  1. Segredo de Justiça (RF09): `RESTRICTED` nunca chega ao provedor.
 *  2. Sigilo não verificado (`UNKNOWN`) também bloqueia: só `PUBLIC` com evidência no cadastro chega ao provedor (ADR 016, #61).
 *  3. Sem nenhuma fonte com conteúdo: `SOURCE_INCOMPLETE` sem acionar o modelo.
 */
export function preflight(input: AnalysisInput): PreflightResult {
  if (input.confidentiality === "RESTRICTED") return { action: "BLOCK_RESTRICTED", reasons: ["SEGREDO_DE_JUSTICA_RF09"] };
  if (input.confidentiality === "UNKNOWN") return { action: "BLOCK_UNVERIFIED", reasons: ["SIGILO_NAO_VERIFICADO_RF09"] };

  const warnings: string[] = [];
  for (const [source, status] of Object.entries(input.coverage)) {
    if (status === "parcial") warnings.push(`COBERTURA_PARCIAL:${source.toUpperCase()}`);
    if (status === "erro" || status === "timeout") warnings.push(`FONTE_INDISPONIVEL:${source.toUpperCase()}`);
  }

  const withContent = [...buildSourceIndex(input).values()].filter((e) => e.hasContent);
  if (withContent.length === 0) return { action: "SOURCE_INCOMPLETE", reasons: ["NENHUMA_FONTE_COM_CONTEUDO"], warnings };

  if (hasInjectionMarkers(input)) warnings.push("POSSIVEL_INJECAO_DE_PROMPT_NO_TEOR");
  return { action: "PROCEED", warnings };
}
