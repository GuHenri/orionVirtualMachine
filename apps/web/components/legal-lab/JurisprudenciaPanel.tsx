"use client";

import d from "../decisao/decisao.module.css";
import s from "../mission-control/mission-control.module.css";
import { useState } from "react";
import { formatBrasiliaDay } from "./format";
import { JsonViewer, labBox, RequestMeta, StateBanner, UpstreamFailureAlert } from "./LabCommon";
import type { Decision, JurisprudenciaResponse } from "./types";
import { useLabQuery } from "./useLabQuery";

type Filters = {
  query: string;
  relator: string;
  orgaoJulgador: string;
  processo: string;
  dataJulgamento: string;
  dataPublicacao: string;
};

const EMPTY: Filters = { query: "Dano moral", relator: "", orgaoJulgador: "", processo: "", dataJulgamento: "", dataPublicacao: "" };
const PAGE_SIZE = 10;

export function JurisprudenciaPanel() {
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const { state, run } = useLabQuery<JurisprudenciaResponse>("/api/bff/lab/jurisprudencia");

  function search(pagina: number) {
    void run({ ...filters, pagina, tamanho: PAGE_SIZE });
  }
  const set = (key: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement>) => setFilters({ ...filters, [key]: e.target.value });

  return (
    <section aria-labelledby="juris-title">
      <div className={d.bancada}>
      <div className={`${s.card} ${d.consulta}`}>
      <h2 id="juris-title" className={s.cardTitle}>Jurisprudência — TJDFT</h2>
      <form
        aria-label="Pesquisar jurisprudência"
        onSubmit={(e) => {
          e.preventDefault();
          search(0);
        }}
        style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}
      >
        <Field label="Palavras-chave" name="query" value={filters.query} onChange={set("query")} />
        <Field label="Relator" name="relator" value={filters.relator} onChange={set("relator")} />
        <Field label="Órgão julgador" name="orgaoJulgador" value={filters.orgaoJulgador} onChange={set("orgaoJulgador")} />
        <Field label="Número do processo" name="processo" value={filters.processo} onChange={set("processo")} />
        <Field label="Data de julgamento" name="dataJulgamento" type="date" value={filters.dataJulgamento} onChange={set("dataJulgamento")} />
        <Field label="Data de publicação" name="dataPublicacao" type="date" value={filters.dataPublicacao} onChange={set("dataPublicacao")} />
        <div style={{ alignSelf: "end" }}>
          <button type="submit" disabled={state.kind === "loading"} style={{ padding: "10px 16px", fontWeight: 600 }}>
            Pesquisar jurisprudência
          </button>
        </div>
      </form>
      <p className={d.nota}>Relator, órgão julgador e datas filtram o valor exato. Até {PAGE_SIZE} decisões por página.</p>
      </div>
      <div className={d.resultados}>
      <StateBanner state={state} />
      {state.kind === "done" && <JurisResult data={state.data} onPage={search} />}
      </div>
      </div>
    </section>
  );
}

function Field({ label, name, value, onChange, type = "text" }: { label: string; name: string; value: string; onChange: React.ChangeEventHandler<HTMLInputElement>; type?: string }) {
  return (
    <label>
      {label}
      <input name={name} type={type} value={value} onChange={onChange} style={{ display: "block", width: "100%", padding: 10 }} />
    </label>
  );
}

function JurisResult({ data, onPage }: { data: JurisprudenciaResponse; onPage: (pagina: number) => void }) {
  const { upstream } = data;
  const lastPage = data.total === null ? 0 : Math.max(0, Math.ceil(data.total / data.tamanho) - 1);
  return (
    <div aria-live="polite">
      <RequestMeta upstream={upstream} total={data.total} />
      <UpstreamFailureAlert upstream={upstream} />
      {!upstream.failure && data.decisoes.length === 0 && (
        <p role="status" style={labBox}>
          Nenhuma decisão encontrada para esta pesquisa{data.pagina > 0 ? " nesta página" : ""}.
        </p>
      )}
      {data.decisoes.map((d, i) => (
        <DecisionCard key={d.uuid ?? `${d.processo}-${i}`} decision={d} />
      ))}
      {!upstream.failure && (
        <nav aria-label="Paginação" style={{ display: "flex", gap: 12, alignItems: "center", margin: "16px 0" }}>
          <button type="button" disabled={data.pagina <= 0} onClick={() => onPage(data.pagina - 1)}>
            Anterior
          </button>
          <span>
            Página {data.pagina + 1} de {lastPage + 1}
          </span>
          <button type="button" disabled={data.pagina >= lastPage} onClick={() => onPage(data.pagina + 1)}>
            Próxima
          </button>
        </nav>
      )}
      <JsonViewer title="Resposta JSON original (página inteira)" data={data.raw} />
    </div>
  );
}

function DecisionCard({ decision: d }: { decision: Decision }) {
  return (
    <article style={{ ...labBox, margin: "16px 0" }} aria-label={`Decisão ${d.processo ?? ""}`}>
      <h3 style={{ marginTop: 0 }}>{d.processo ?? "Processo não informado"}</h3>
      {d.segredoJustica && <p role="note"><strong>Segredo de justiça</strong> sinalizado pela fonte.</p>}
      <dl style={{ display: "grid", gridTemplateColumns: "minmax(140px, 200px) 1fr", gap: "6px 12px", margin: 0 }}>
        <Row label="Relator" value={d.relator} />
        <Row label="Órgão julgador" value={d.orgaoJulgador} />
        <Row label="Data de julgamento" value={d.dataJulgamento ? formatBrasiliaDay(d.dataJulgamento) : null} />
        <Row label="Data de publicação" value={d.dataPublicacao ? formatBrasiliaDay(d.dataPublicacao) : null} />
        <Row label="Tipo" value={[d.base, d.subbase].filter(Boolean).join(" / ") || null} />
        <Row label="Decisão" value={d.decisao} />
      </dl>
      <h4>Ementa</h4>
      <p style={{ whiteSpace: "pre-wrap", maxHeight: 260, overflow: "auto" }}>{d.ementa ?? <em>não informada</em>}</p>
      <details>
      <summary>Inteiro teor</summary>
      {d.inteiroTeor ? (
        <p style={{ whiteSpace: "pre-wrap", maxHeight: 260, overflow: "auto" }}>{d.inteiroTeor}</p>
      ) : (
        <p>
          <em>
            {d.possuiInteiroTeor
              ? "A fonte indica que há inteiro teor, mas não o entregou nesta resposta."
              : "A fonte não indica inteiro teor para esta decisão."}
          </em>
        </p>
      )}
      </details>
      <JsonViewer title="JSON original deste resultado" data={d.raw} />
    </article>
  );
}

function Row({ label, value }: { label: string; value: string | null }) {
  return (
    <>
      <dt style={{ color: "var(--mc-mut, #5c6570)" }}>{label}</dt>
      <dd style={{ margin: 0 }}>{value ?? <em>não informado</em>}</dd>
    </>
  );
}
