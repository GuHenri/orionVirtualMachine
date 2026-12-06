import { useState } from "react";
import d from "../decisao/decisao.module.css";
import s from "../mission-control/mission-control.module.css";
import { quietButton } from "../mission-control/quiet-button";
import { formatSourceDate } from "../legal-lab/format";
import { CoverageBadge } from "./Badges";
import { SOURCE_LABEL, type ProcessRow, type SourceId } from "./types";

const SOURCES: SourceId[] = ["djen", "datajud", "jurisprudencia"];
const LIMITE = 5;

/** Lista compacta: número, última publicação e classe; a fonte só aparece na linha quando tem falha ou não trouxe dados. */
export function ProcessTable({ rows, selected, onSelect }: { rows: ProcessRow[]; selected: string | null; onSelect: (numero: string) => void }) {
  const [todos, setTodos] = useState(false);
  // O processo selecionado nunca fica escondido pelo limite.
  const visiveis = todos ? rows : rows.filter((r, i) => i < LIMITE || r.numero === selected);
  return (
    <section className={s.card} aria-labelledby="processes-title">
      <div className={s.cardHead}>
        <h2 id="processes-title" className={s.cardTitle}>
          Processos <span className={s.cardCount}>({rows.length})</span>
        </h2>
        {rows.length > LIMITE && (
          <button type="button" className={s.showMore} style={quietButton} aria-expanded={todos} onClick={() => setTodos((v) => !v)}>
            {todos ? "Mostrar menos" : "Mostrar todos"}
          </button>
        )}
      </div>
      <ul className={d.lista} aria-label="Processos coletados">
        {visiveis.map((r) => {
          const active = r.numero === selected;
          const faltas = SOURCES.filter((f) => r.cobertura[f].status !== "ok");
          return (
            <li key={r.numero}>
              <button type="button" className={`${d.linha} ${d.processo} ${faltas.length ? d.warn : ""} ${active ? d.atual : ""}`} onClick={() => onSelect(r.numero)} aria-pressed={active} aria-label={`Abrir processo ${r.mascara}`}>
                <span className={d.numero}>{r.mascara}</span>
                <span className={`${d.numero} ${d.fim}`}>{r.ultimaPublicacao ? formatSourceDate(r.ultimaPublicacao.data) : "—"}</span>
                <span className={`${d.sub} ${d.pendencia}`}>{r.classe?.valor ?? "Classe não informada"}</span>
                {faltas.length > 0 && (
                  <span className={d.selos}>
                    {faltas.map((f) => (
                      <span key={f} className={d.fonte}>
                        <span className={d.sub}>{SOURCE_LABEL[f]}</span>
                        <CoverageBadge coverage={r.cobertura[f]} source={f} />
                      </span>
                    ))}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
