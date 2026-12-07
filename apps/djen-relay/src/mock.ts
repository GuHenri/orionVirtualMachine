/**
 * DJEN simulado com dados 100% sintéticos (nenhuma pessoa, OAB ou processo real).
 * Cenários por número de OAB (UF qualquer): 40300 → 403, 42900 → 429, 50000 → 500, 99999 → sem resultados.
 * Qualquer outro número devolve MOCK_TOTAL comunicações fictícias (padrão 23), com paginação 5 ou 100.
 */
export type MockReply = { status: number; headers: Record<string, string>; body: unknown };

const TOTAL = 23;
const ADVOGADO = "Advogado Sintetico de Teste";

function item(i: number, oab: string, uf: string): Record<string, unknown> {
  const dia = String((i % 27) + 1).padStart(2, "0");
  const seq = String(1000 + i).padStart(7, "0");
  return {
    id: 9_000_000 + i,
    numero_processo: `${seq}2024807000${i % 10}`.slice(0, 20).padEnd(20, "0"),
    numeroprocessocommascara: `${seq}-00.2024.8.07.0001`,
    data_disponibilizacao: `2026-11-${dia}`,
    siglaTribunal: "TJDFT",
    tipoComunicacao: "Intimação",
    tipoDocumento: "Despacho",
    meiocompleto: "Diário de Justiça Eletrônico Nacional",
    nomeOrgao: "1ª Vara Cível Sintética",
    nomeClasse: "PROCEDIMENTO COMUM CÍVEL",
    texto: `Texto sintético ${i}: intimação fictícia para fins de teste do relay.`,
    link: `https://exemplo.invalid/comunicacao/${9_000_000 + i}`,
    destinatarios: [{ nome: "Parte Sintetica", polo: "A" }],
    destinatarioadvogados: [{ advogado: { nome: ADVOGADO, numero_oab: oab, uf_oab: uf } }],
  };
}

export function mockDjen(path: string, query: URLSearchParams): MockReply {
  const rate = { "x-ratelimit-limit": "20", "x-ratelimit-remaining": "19" };
  if (path.endsWith("/comunicacao/tribunal")) {
    return { status: 200, headers: {}, body: [{ uf: "DF", instituicoes: [{ sigla: "TJDFT", dataUltimoEnvio: "05/12/2026" }] }] };
  }
  const oab = query.get("numeroOab") ?? "";
  const uf = (query.get("ufOab") ?? "DF").toUpperCase();
  if (oab === "40300") return { status: 403, headers: {}, body: { message: "Forbidden (mock)" } };
  if (oab === "42900") return { status: 429, headers: { "retry-after": "60", "x-ratelimit-limit": "20", "x-ratelimit-remaining": "0" }, body: { message: "Too Many Requests (mock)" } };
  if (oab === "50000") return { status: 500, headers: {}, body: { message: "Internal error (mock)" } };
  const size = Number(query.get("itensPorPagina")) === 100 ? 100 : 5;
  const page = Math.max(1, Number(query.get("pagina")) || 1);
  const total = oab === "99999" ? 0 : Number(process.env.MOCK_TOTAL) > 0 ? Number(process.env.MOCK_TOTAL) : TOTAL;
  const from = (page - 1) * size;
  const items = Array.from({ length: Math.max(0, Math.min(size, total - from)) }, (_, k) => item(from + k + 1, oab || "00000", uf));
  return { status: 200, headers: rate, body: { status: "success", message: "Sucesso (mock)", count: total, items } };
}
