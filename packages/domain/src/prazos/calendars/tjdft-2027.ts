import type { CalendarEventKind, CalendarEventScope, CalendarYearPack, EventEffect, ForensicCalendarEvent } from "../calendar";

/**
 * Calendário forense do TJDFT para 2027: PROVISÓRIO. A Portaria Conjunta de feriados e expedientes de 2027 ainda não foi
 * publicada (consulta em 22/11/2026). Este pacote tem SÓ o que decorre de lei, com as mesmas categorias da tabela oficial
 * de 2026 (`tjdft-2026.ts`):
 *  - feriados nacionais (Lei 662/1949, Lei 6.802/1980, Lei 14.759/2023);
 *  - feriados forenses e recesso do art. 60 da Lei 11.697/2008 (carnaval, Semana Santa, 11/08, 01-02/11, 08/12 e recesso
 *    de dezembro/janeiro), com as datas móveis calculadas a partir da Páscoa (28/03/2027);
 *  - datas que em 2026 dependeram de portaria (Corpus Christi, Dia do Servidor) entram com
 *    efeito `UNVERIFIED`.
 * `provisional: true` faz o motor devolver `REQUIRES_REVIEW` para QUALQUER cálculo que toque 2027: a data aparece para
 * conferência, mas nunca como sugestão validada. Quando a portaria sair, substituir por um pacote oficial (sem `provisional`).
 */
const LEI_11697 = "https://www.planalto.gov.br/ccivil_03/_ato2007-2010/2008/lei/l11697.htm";
const LEI_662 = "https://www.planalto.gov.br/ccivil_03/leis/l0662.htm";
const LEI_6802 = "https://www.planalto.gov.br/ccivil_03/leis/l6802.htm";
const LEI_14759 = "https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2023/lei/l14759.htm";
const LEI_8112 = "https://www.planalto.gov.br/ccivil_03/leis/l8112cons.htm";
const VERIFIED_AT = "2026-11-22";

type Row = {
  id: string;
  from: string;
  to?: string;
  kind: CalendarEventKind;
  scope: CalendarEventScope;
  label: string;
  basis: string;
  src: string;
  effect?: EventEffect;
  note?: string;
};

const NACIONAL = (r: Omit<Row, "kind" | "scope">): Row => ({ kind: "FERIADO_LEGAL", scope: "NACIONAL", ...r });
const FORENSE = (r: Omit<Row, "kind" | "scope" | "src" | "basis">): Row => ({ kind: "FERIADO_FORENSE", scope: "FORENSE", basis: "Art. 60 da Lei 11.697/2008", src: LEI_11697, ...r });
const RECESSO = (r: Omit<Row, "kind" | "scope" | "src" | "basis">): Row => ({ kind: "RECESSO", scope: "FORENSE", basis: "Art. 60 da Lei 11.697/2008", src: LEI_11697, ...r });
const SEM_PORTARIA = "Em 2026 a data dependeu de portaria; a de 2027 ainda não foi publicada.";

const ROWS: Row[] = [
  NACIONAL({ id: "2027-confraternizacao", from: "2027-01-01", label: "Confraternização Universal", basis: "Art. 1º da Lei 662/1949", src: LEI_662 }),
  RECESSO({ id: "2027-recesso-janeiro", from: "2027-01-02", to: "2027-01-06", label: "Recesso forense" }),
  FORENSE({ id: "2027-carnaval", from: "2027-02-08", to: "2027-02-10", label: "Feriado forense (carnaval e Quarta-feira de Cinzas)" }),
  FORENSE({ id: "2027-semana-santa", from: "2027-03-24", to: "2027-03-28", label: "Semana Santa" }),
  NACIONAL({ id: "2027-tiradentes", from: "2027-04-21", label: "Tiradentes", basis: "Art. 1º da Lei 662/1949", src: LEI_662 }),
  NACIONAL({ id: "2027-trabalho", from: "2027-05-01", label: "Dia Mundial do Trabalho", basis: "Art. 1º da Lei 662/1949", src: LEI_662 }),
  { id: "2027-corpus-christi", from: "2027-05-27", kind: "PONTO_FACULTATIVO", scope: "TRIBUNAL", label: "Corpus Christi", basis: "Sem portaria de 2027", src: LEI_11697, effect: "UNVERIFIED", note: SEM_PORTARIA },
  FORENSE({ id: "2027-forense-0811", from: "2027-08-11", label: "Feriado forense" }),
  NACIONAL({ id: "2027-independencia", from: "2027-09-07", label: "Independência do Brasil", basis: "Art. 1º da Lei 662/1949", src: LEI_662 }),
  NACIONAL({ id: "2027-aparecida", from: "2027-10-12", label: "Nossa Senhora Aparecida", basis: "Art. 1º da Lei 6.802/1980", src: LEI_6802 }),
  { id: "2027-servidor-1028", from: "2027-10-28", kind: "NAO_CLASSIFICADO", scope: "TRIBUNAL", label: "Dia do Servidor Público", basis: "Art. 236 da Lei 8.112/1990 (data e eventual transferência dependem de portaria)", src: LEI_8112, effect: "UNVERIFIED", note: SEM_PORTARIA },
  FORENSE({ id: "2027-forense-1101", from: "2027-11-01", to: "2027-11-02", label: "Feriado forense (Finados)" }),
  NACIONAL({ id: "2027-republica", from: "2027-11-15", label: "Proclamação da República", basis: "Art. 1º da Lei 662/1949", src: LEI_662 }),
  NACIONAL({ id: "2027-consciencia-negra", from: "2027-11-20", label: "Dia Nacional de Zumbi e da Consciência Negra", basis: "Lei 14.759/2023", src: LEI_14759 }),
  FORENSE({ id: "2027-forense-1208", from: "2027-12-08", label: "Feriado forense" }),
  // Art. 60, I, da Lei 11.697/2008: recesso de 20/12 a 06/01, inclusive (24/12 e 31/12 estão DENTRO do recesso legal).
  RECESSO({ id: "2027-recesso-dezembro", from: "2027-12-20", to: "2027-12-31", label: "Recesso forense" }),
  NACIONAL({ id: "2027-natal", from: "2027-12-25", label: "Natal", basis: "Art. 1º da Lei 662/1949", src: LEI_662 }),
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
    sourceUrl: r.src,
    verifiedAt: VERIFIED_AT,
    ...(r.note ? { note: r.note } : {}),
  };
}

export const TJDFT_2027_PACK: CalendarYearPack = {
  tribunal: "TJDFT",
  year: 2027,
  sourceVersion: "tjdft-2027@provisorio-2026-11-22",
  verifiedAt: VERIFIED_AT,
  sources: [LEI_11697, LEI_662, LEI_6802, LEI_14759, LEI_8112],
  events: ROWS.map(toEvent),
  provisional: true,
  caveats: [
    "PROVISÓRIO: a Portaria Conjunta de feriados de 2027 do TJDFT não foi publicada até 22/11/2026. Nenhum cálculo que toque 2027 sai como sugestão validada.",
    "Só datas fixadas em lei; pontos facultativos e suspensões por portaria de 2027 ainda não constam.",
    "O período do art. 220 do CPC (20/12 a 20/01) é aplicado por regra, não por esta lista.",
  ],
};
