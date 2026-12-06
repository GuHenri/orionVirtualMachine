import type { CalendarEventKind, CalendarEventScope, CalendarYearPack, EventEffect, ForensicCalendarEvent } from "../calendar";

/**
 * Calendário forense do TJDFT para 2026. Cada item vem da tabela oficial do TJDFT (página "Feriados e expedientes
 * suspensos"), conferida com a Portaria Conjunta 105/2025 e a notícia oficial de 29/12/2025. `legalBasis` reproduz o
 * que a fonte imprime, inclusive divergências (ex.: "11967" x "11697"): NÃO corrigir sem nova verificação.
 * Efeito `UNVERIFIED` = a fonte lista a data mas não afirma o efeito sobre prazos (ver Docs/domain/regras-prazos.md).
 */
const TABELA = "https://www.tjdft.jus.br/feriados-e-expedientes-suspensos";
const PORTARIA = "https://sei.tjdft.jus.br/sei/publicacoes/controlador_publicacoes.php?acao=publicacao_visualizar&id_orgao_publicacao=0&id_documento=5146952";
const NOTICIA = "https://www.tjdft.jus.br/institucional/imprensa/noticias/2025/dezembro/tjdft-divulga-calendario-de-feriados-de-2026";
const VERIFIED_AT = "2026-11-17";
const BASE_SEM_IMPRESSA = "Tabela oficial TJDFT 2026; base legal não impressa na tabela";

type Row = {
  id: string;
  from: string;
  to?: string;
  kind: CalendarEventKind;
  scope: CalendarEventScope;
  label: string;
  basis: string;
  effect?: EventEffect;
  src?: string;
  note?: string;
};

const FERIADO = (r: Omit<Row, "kind" | "scope"> & { scope?: CalendarEventScope }): Row => ({ kind: "FERIADO_LEGAL", scope: "NACIONAL", ...r });

const ROWS: Row[] = [
  FERIADO({ id: "2026-confraternizacao", from: "2026-01-01", label: "Confraternização Universal", basis: BASE_SEM_IMPRESSA }),
  { id: "2026-recesso-janeiro", from: "2026-01-02", to: "2026-01-06", kind: "RECESSO", scope: "FORENSE", label: "Recesso forense", basis: "Art. 60, Lei 11967/2008 (grafia da tabela; as demais linhas citam 11697)" },
  { id: "2026-carnaval", from: "2026-02-16", to: "2026-02-18", kind: "FERIADO_FORENSE", scope: "FORENSE", label: "Feriado forense (16 a 18/02)", basis: "Art. 60, Lei 11967/2008 (grafia da tabela; as demais linhas citam 11697)" },
  { id: "2026-semana-santa", from: "2026-04-01", to: "2026-04-05", kind: "FERIADO_FORENSE", scope: "FORENSE", label: "Semana Santa", basis: "Art. 60, Lei 11697/2008" },
  { id: "2026-ponto-0420", from: "2026-04-20", kind: "PONTO_FACULTATIVO", scope: "TRIBUNAL", label: "Ponto facultativo", basis: "Portaria Conjunta 105/2025, art. 2º, IV", effect: "UNVERIFIED", src: PORTARIA, note: "A Portaria não declara efeito de ponto facultativo sobre prazos (arts. 4º e 5º falam só em feriado)." },
  FERIADO({ id: "2026-tiradentes", from: "2026-04-21", label: "Tiradentes", basis: "Lei 662/1949" }),
  FERIADO({ id: "2026-trabalho", from: "2026-05-01", label: "Dia Mundial do Trabalho", basis: "Art. 1º da Lei 662/1949" }),
  { id: "2026-ponto-0604", from: "2026-06-04", kind: "PONTO_FACULTATIVO", scope: "TRIBUNAL", label: "Corpus Christi", basis: "Portaria Conjunta 105/2025, art. 2º, VII (\"ponto facultativo (Corpus Christi)\")", effect: "UNVERIFIED", src: PORTARIA, note: "A tabela do TJDFT lista apenas \"Corpus Christi\", sem rótulo; a Portaria e a notícia o chamam de ponto facultativo." },
  { id: "2026-ponto-0605", from: "2026-06-05", kind: "PONTO_FACULTATIVO", scope: "TRIBUNAL", label: "Ponto facultativo", basis: "Portaria Conjunta 105/2025, art. 2º, VIII", effect: "UNVERIFIED", src: PORTARIA },
  { id: "2026-ponto-0629", from: "2026-06-29", kind: "PONTO_FACULTATIVO", scope: "TRIBUNAL", label: "Ponto facultativo", basis: "Portaria Conjunta 48/2026 (texto não localizado)", effect: "UNVERIFIED", src: TABELA, note: "Portaria Conjunta 48/2026 citada apenas na tabela; sem texto, sem data." },
  { id: "2026-ponto-0810", from: "2026-08-10", kind: "PONTO_FACULTATIVO", scope: "TRIBUNAL", label: "Ponto facultativo", basis: "Portaria Conjunta 105/2025, art. 2º, IX", effect: "UNVERIFIED", src: PORTARIA },
  { id: "2026-forense-0811", from: "2026-08-11", kind: "FERIADO_FORENSE", scope: "FORENSE", label: "Feriado forense", basis: "Art. 60 da Lei 11.697/2008" },
  FERIADO({ id: "2026-independencia", from: "2026-09-07", label: "Independência do Brasil", basis: "Art. 1º da Lei 662/1949" }),
  FERIADO({ id: "2026-aparecida", from: "2026-10-12", label: "Nossa Senhora Aparecida", basis: "Art. 1º da Lei 6802/1980" }),
  { id: "2026-servidor-1030", from: "2026-10-30", kind: "FERIADO_FORENSE", scope: "TRIBUNAL", label: "Dia do Servidor Público (transferido de 28/10)", basis: "Lei 8112/90 e Port. Conj. 105/2025 (tabela); art. 236 da Lei 8.112/1990 (notícia oficial)", src: NOTICIA, note: "A notícia oficial diz \"será feriado\"; a tabela não rotula; o inciso da Portaria (art. 2º, XIII) não usa a palavra feriado. Tratado como feriado: submeter à revisão jurídica." },
  { id: "2026-forense-1101", from: "2026-11-01", to: "2026-11-02", kind: "FERIADO_FORENSE", scope: "FORENSE", label: "Feriado forense (Finados)", basis: "Art. 60, Lei 11697/2008" },
  FERIADO({ id: "2026-republica", from: "2026-11-15", label: "Proclamação da República", basis: "Art. 1º da Lei 662/1949" }),
  FERIADO({ id: "2026-consciencia-negra", from: "2026-11-20", label: "Dia Nacional de Zumbi e da Consciência Negra", basis: "Lei 14759/2023" }),
  { id: "2026-ponto-1207", from: "2026-12-07", kind: "PONTO_FACULTATIVO", scope: "TRIBUNAL", label: "Ponto facultativo", basis: "Portaria Conjunta 105/2025, art. 2º, XVII", effect: "UNVERIFIED", src: PORTARIA },
  { id: "2026-forense-1208", from: "2026-12-08", kind: "FERIADO_FORENSE", scope: "FORENSE", label: "Feriado forense", basis: "Art. 60 da Lei 11.697/2008" },
  { id: "2026-recesso-dezembro-a", from: "2026-12-20", to: "2026-12-23", kind: "RECESSO", scope: "FORENSE", label: "Recesso forense", basis: "Art. 60, Lei 11697/2008" },
  { id: "2026-vespera-natal", from: "2026-12-24", kind: "NAO_CLASSIFICADO", scope: "TRIBUNAL", label: "Véspera de Natal", basis: "Portaria Conjunta 105/2025, art. 2º, XIX (sem rótulo)", effect: "UNVERIFIED", src: PORTARIA, note: "Sem rótulo e sem base legal na tabela; listada no art. 2º da Portaria." },
  FERIADO({ id: "2026-natal", from: "2026-12-25", label: "Natal", basis: "Art. 1º da Lei 662/1949" }),
  { id: "2026-recesso-dezembro-b", from: "2026-12-26", to: "2026-12-30", kind: "RECESSO", scope: "FORENSE", label: "Recesso forense", basis: "Art. 60, Lei 11697/2008" },
  { id: "2026-vespera-ano-novo", from: "2026-12-31", kind: "NAO_CLASSIFICADO", scope: "TRIBUNAL", label: "Véspera de Ano-Novo", basis: "Portaria Conjunta 105/2025, art. 2º, XXI (sem rótulo)", effect: "UNVERIFIED", src: PORTARIA, note: "Sem rótulo e sem base legal na tabela; listada no art. 2º da Portaria." },
];

function toEvent(r: Row): ForensicCalendarEvent {
  const effect: EventEffect = r.effect ?? "SUSPENDS";
  return {
    id: r.id,
    dateStart: r.from,
    dateEnd: r.to ?? r.from,
    tribunal: "TJDFT",
    scope: r.scope,
    kind: r.kind,
    label: r.label,
    countingEffect: effect,
    expirationEffect: effect,
    legalBasis: r.basis,
    sourceUrl: r.src ?? TABELA,
    verifiedAt: VERIFIED_AT,
    ...(r.note ? { note: r.note } : {}),
  };
}

export const TJDFT_2026_PACK: CalendarYearPack = {
  tribunal: "TJDFT",
  year: 2026,
  sourceVersion: "tjdft-2026@2025-12-29",
  verifiedAt: VERIFIED_AT,
  sources: [TABELA, PORTARIA, NOTICIA],
  events: ROWS.map(toEvent),
  caveats: [
    "Pontos facultativos (20/04, 04/06, 05/06, 29/06, 10/08, 07/12) e as vésperas de 24/12 e 31/12 têm efeito sobre prazos NÃO comprovado.",
    "Portaria Conjunta 48/2026 não foi localizada; suspensões posteriores a 29/12/2025 devem ser cadastradas como novos eventos.",
    "O período do art. 220 do CPC (20/12 a 20/01) é aplicado por regra, não por esta lista.",
  ],
};
