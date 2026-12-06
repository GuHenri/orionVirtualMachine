/**
 * Pesquisa em processos do escritório. Modelo de LEITURA sobre o que o Orion já guarda (nenhuma consulta externa).
 *
 * RF09: classe, órgão julgador, assuntos, movimentações, ato do prazo e texto de análise só são PESQUISADOS e mostrados em
 * processo comprovadamente público (`sigilo_level = 0`). Em sigiloso ou não verificado, só o número e o tipo de comunicação
 * da publicação encontram o processo (casar texto oculto já revelaria o conteúdo).
 */
import { maskProcessNumber, type Principal } from "@juridico-ia/security";
import type pg from "pg";
import { withTenantTx } from "../../../database/pool";

export const SEARCH_LIMIT = 20;
const MAX_TERMS = 6;
const SNIPPET = 160;

export type SearchScope = { prazos: boolean; analises: boolean };

export type SearchField = "NUMERO" | "CLASSE" | "ORGAO" | "ASSUNTO" | "MOVIMENTACAO" | "COMUNICACAO" | "ATO" | "ANALISE_IA" | "ANALISE_IA_NAO_REVISADA";

const ACCENTED = "ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç";
const PLAIN = "AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc";

const fold = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Termos normalizados (sem acento, minúsculos). Número digitado com máscara CNJ vira só dígitos. */
export function searchTerms(q: string): string[] {
  const terms = q
    .split(/\s+/)
    .map((t) => (/^[\d./-]+$/.test(t) ? t.replace(/\D/g, "") : fold(t)))
    .filter((t) => t.length >= 2);
  return [...new Set(terms)].slice(0, MAX_TERMS);
}

const likePattern = (term: string) => `%${term.replace(/[\\%_]/g, "\\$&")}%`;

/** Janela do texto em torno do primeiro termo encontrado. */
export function snippet(text: string, terms: string[]): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= SNIPPET) return flat;
  const folded = fold(flat);
  const at = terms.map((t) => folded.indexOf(t)).find((i) => i >= 0) ?? 0;
  const start = Math.max(0, Math.min(at - 40, flat.length - SNIPPET));
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + SNIPPET)}${start + SNIPPET < flat.length ? "…" : ""}`;
}

const arr = (expr: string) => `CASE WHEN jsonb_typeof(${expr}) = 'array' THEN ${expr} ELSE '[]'::jsonb END`;

// $1 tenant · $2 padrões LIKE · $3 prazos liberados · $4 análises liberadas · $5 limite
const SQL = `
WITH base AS (
  SELECT process_number FROM tracked_processes WHERE tenant_id = $1
  UNION SELECT process_number FROM process_deadlines WHERE tenant_id = $1 AND $3::boolean
  UNION SELECT process_number FROM process_representations WHERE tenant_id = $1 AND status = 'ACTIVE' AND $3::boolean
  UNION SELECT process_number FROM process_analyses WHERE tenant_id = $1 AND $4::boolean
),
publico AS (
  SELECT process_number, snapshot FROM tracked_processes WHERE tenant_id = $1 AND sigilo_level = 0
),
grau AS (
  SELECT p.process_number, g.value AS g FROM publico p CROSS JOIN LATERAL jsonb_array_elements(${arr("p.snapshot")}) g
),
analise AS (
  SELECT DISTINCT ON (a.process_number) a.process_number, a.status, a.confidentiality, a.result
    FROM process_analyses a
   WHERE a.tenant_id = $1 AND $4::boolean
   ORDER BY a.process_number, a.created_at DESC
),
analise_publica AS (
  SELECT a.process_number, CASE WHEN a.status = 'REVIEW_REQUIRED' THEN 'ANALISE_IA_NAO_REVISADA' ELSE 'ANALISE_IA' END AS campo, a.result
    FROM analise a JOIN publico p ON p.process_number = a.process_number
   WHERE a.confidentiality = 'PUBLIC' AND a.status IN ('REVIEW_REQUIRED', 'APPROVED', 'PUBLISHED')
),
docs (process_number, campo, texto, ordem) AS (
  SELECT process_number, 'NUMERO', process_number, 0 FROM base
  UNION ALL SELECT process_number, 'CLASSE', g->>'classe', 1 FROM grau
  UNION ALL SELECT process_number, 'ASSUNTO', s.value, 2 FROM grau CROSS JOIN LATERAL jsonb_array_elements_text(${arr("g->'assuntos'")}) s
  UNION ALL SELECT process_number, 'ORGAO', g->>'orgaoJulgador', 3 FROM grau
  UNION ALL SELECT process_number, 'COMUNICACAO', communication_type, 4 FROM process_deadlines WHERE tenant_id = $1 AND $3::boolean
  UNION ALL SELECT d.process_number, 'ATO', replace(d.act_kind, '_', ' '), 5
              FROM process_deadlines d JOIN publico p ON p.process_number = d.process_number WHERE d.tenant_id = $1 AND $3::boolean
  UNION ALL SELECT process_number, campo, result->'processSummary'->>'overview', 6 FROM analise_publica
  UNION ALL SELECT process_number, campo, result->'processSummary'->>'currentSituation', 6 FROM analise_publica
  UNION ALL SELECT process_number, campo, e.value->>'description', 7
              FROM analise_publica CROSS JOIN LATERAL jsonb_array_elements(
                ${arr("result->'processSummary'->'keyEvents'")} || ${arr("result->'assistedSuggestions'->'nextActions'")}
                || ${arr("result->'assistedSuggestions'->'obligations'")} || ${arr("result->'assistedSuggestions'->'risks'")}) e
  UNION ALL SELECT process_number, 'MOVIMENTACAO', m.value->>'descricao', 8
              FROM grau CROSS JOIN LATERAL jsonb_array_elements(${arr("g->'movimentos'")}) m
),
hits AS (
  SELECT d.process_number, d.campo, d.texto, d.ordem, t.i
    FROM docs d
    JOIN unnest($2::text[]) WITH ORDINALITY AS t (padrao, i)
      ON lower(translate(d.texto, '${ACCENTED}', '${PLAIN}')) LIKE t.padrao
),
achados AS (
  SELECT h.process_number, min(h.ordem) AS melhor
    FROM hits h JOIN base b ON b.process_number = h.process_number
   GROUP BY h.process_number
  HAVING count(DISTINCT h.i) = cardinality($2::text[])
   ORDER BY min(h.ordem), h.process_number
   LIMIT $5
)
SELECT a.process_number, t.sigilo_level, t.snapshot->0->>'classe' AS classe, t.snapshot->0->>'orgaoJulgador' AS orgao,
       (SELECT count(*)::int FROM process_deadlines d
         WHERE d.tenant_id = $1 AND d.process_number = a.process_number AND $3::boolean
           AND d.status IN ('SUGGESTED', 'PENDING_REVIEW', 'CONFIRMED', 'CORRECTED')) AS prazos,
       (SELECT json_agg(json_build_object('campo', x.campo, 'texto', x.texto) ORDER BY x.ordem, x.texto)
          FROM (SELECT DISTINCT h.campo, h.texto, h.ordem FROM hits h
                 WHERE h.process_number = a.process_number AND h.campo <> 'NUMERO'
                 ORDER BY h.ordem, h.texto LIMIT 3) x) AS trechos
  FROM achados a
  LEFT JOIN tracked_processes t ON t.tenant_id = $1 AND t.process_number = a.process_number
 ORDER BY a.melhor, a.process_number`;

type Row = {
  process_number: string;
  sigilo_level: number | null;
  classe: string | null;
  orgao: string | null;
  prazos: number;
  trechos: { campo: SearchField; texto: string }[] | null;
};

export class ProcessSearchService {
  constructor(private readonly pool: pg.Pool) {}

  async search(principal: Principal, terms: string[], scope: SearchScope) {
    const rows = await withTenantTx(this.pool, principal.tenantId, async (client) =>
      (await client.query<Row>(SQL, [principal.tenantId, terms.map(likePattern), scope.prazos, scope.analises, SEARCH_LIMIT + 1])).rows,
    );
    const itens = rows.slice(0, SEARCH_LIMIT).map((r) => {
      const sigilo = r.sigilo_level === null ? "NAO_VERIFICADO" : r.sigilo_level === 0 ? "PUBLICO" : "SEGREDO_DE_JUSTICA";
      const trechos = (r.trechos ?? []).map((t) => ({ campo: t.campo, trecho: snippet(t.texto, terms) }));
      return {
        // O número completo só sai para quem já o vê na carteira de análises; para os demais vale a minimização de Prazos.
        numeroProcesso: scope.analises ? r.process_number : null,
        mascara: maskProcessNumber(r.process_number),
        sigilo,
        classe: sigilo === "PUBLICO" ? r.classe : null,
        orgaoJulgador: sigilo === "PUBLICO" ? r.orgao : null,
        prazosRegistrados: scope.prazos ? r.prazos : null,
        correspondencias: trechos.length ? trechos : [{ campo: "NUMERO" as const, trecho: null }],
      };
    });
    return { itens, truncado: rows.length > SEARCH_LIMIT, limite: SEARCH_LIMIT };
  }
}
