"use client";

import d from "../decisao/decisao.module.css";
import s from "../mission-control/mission-control.module.css";
import { useState } from "react";
import { formatCnj, formatSourceDate } from "./format";
import { JsonViewer, labBox, RequestMeta, StateBanner, UpstreamFailureAlert } from "./LabCommon";
import type { DatajudProcess, DatajudResponse } from "./types";
import { useLabQuery } from "./useLabQuery";

/** Processo de referência do pedido; pode não existir no DataJud (a fonte é quem decide). */
const REFERENCE_NUMBER = "0731834-60.2023.8.07.0015";

const FIELD_LABELS: Record<string, string> = {
  tribunal: "tribunal",
  grau: "grau",
  classe: "classe",
  assuntos: "assuntos",
  orgaoJulgador: "órgão julgador",
  dataAjuizamento: "data de ajuizamento",
  movimentos: "movimentações",
};

export function DatajudPanel() {
  const [numero, setNumero] = useState(REFERENCE_NUMBER);
  const { state, run } = useLabQuery<DatajudResponse>("/api/bff/lab/datajud");

  return (
    <section aria-labelledby="datajud-title">
      <div className={d.bancada}>
      <div className={`${s.card} ${d.consulta}`}>
      <h2 id="datajud-title" className={s.cardTitle}>Processos — DataJud (TJDFT)</h2>
      <form
        aria-label="Pesquisar processo no DataJud"
        onSubmit={(e) => {
          e.preventDefault();
          void run({ numeroProcesso: numero });
        }}
        style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end" }}
      >
        <label style={{ flex: "1 1 320px" }}>
          Número CNJ
          <input
            name="numeroProcesso"
            value={numero}
            onChange={(e) => setNumero(e.target.value)}
            inputMode="numeric"
            required
            style={{ display: "block", width: "100%", padding: 10 }}
          />
        </label>
        <button type="submit" disabled={state.kind === "loading"} style={{ padding: "10px 16px", fontWeight: 600 }}>
          Consultar DataJud
        </button>
      </form>
      <p className={d.nota}>O número de referência é só um ponto de partida: se a fonte não o encontrar, nada é inventado.</p>
      </div>
      <div className={d.resultados}>
      <StateBanner state={state} />
      {state.kind === "done" && <DatajudResult data={state.data} />}
      </div>
      </div>
    </section>
  );
}

function DatajudResult({ data }: { data: DatajudResponse }) {
  const { upstream } = data;
  return (
    <div aria-live="polite">
      <RequestMeta upstream={upstream} total={data.total} />
      <UpstreamFailureAlert upstream={upstream} />
      {data.parcial && (
        <p role="alert" style={{ ...labBox, borderColor: "#b26a00" }}>
          <strong>Resposta parcial.</strong> O DataJud respondeu HTTP 200, mas {data.parcial.shardsFalhos} de {data.parcial.shardsTotal} partições da busca falharam
          {data.parcial.timedOut ? " e houve timeout interno" : ""}. Os resultados podem estar incompletos e <strong>0 resultados não prova que o processo não existe</strong>;
          consulte novamente.
        </p>
      )}
      {!upstream.failure && !data.parcial && data.processos.length === 0 && (
        <p role="status" style={labBox}>
          Nenhum processo encontrado para {formatCnj(data.query.numeroProcesso)}. A fonte respondeu com 0 resultados (o processo pode não existir ou não ter
          sido publicado no DataJud).
        </p>
      )}
      {data.processos.map((p) => (
        <ProcessCard key={p.id ?? p.grau ?? p.numeroProcesso} process={p} />
      ))}
      <JsonViewer title="Resposta JSON original" data={data.raw} />
    </div>
  );
}

function ProcessCard({ process: p }: { process: DatajudProcess }) {
  return (
    <article style={{ ...labBox, margin: "16px 0" }} aria-label={`Processo ${formatCnj(p.numeroProcesso)} ${p.grau ?? ""}`}>
      <h3 style={{ marginTop: 0 }}>
        {formatCnj(p.numeroProcesso)} {p.grau ? <small>({p.grau})</small> : null}
      </h3>
      <dl style={{ display: "grid", gridTemplateColumns: "minmax(140px, 200px) 1fr", gap: "6px 12px", margin: 0 }}>
        <Row label="Tribunal" value={p.tribunal} />
        <Row label="Classe" value={p.classe} />
        <Row label="Assunto(s)" value={p.assuntos.length ? p.assuntos.join("; ") : null} />
        <Row label="Órgão julgador" value={p.orgaoJulgador} />
        <Row label="Data de ajuizamento" value={p.dataAjuizamento ? formatSourceDate(p.dataAjuizamento) : null} />
        <Row label="Última atualização" value={p.dataHoraUltimaAtualizacao ? formatSourceDate(p.dataHoraUltimaAtualizacao) : null} />
        <Row label="Sistema" value={p.sistema} />
        {Boolean(p.nivelSigilo) && <Row label="Nível de sigilo" value={String(p.nivelSigilo)} />}
      </dl>
      <p style={{ fontSize: 13 }}>
        <strong>Campos ausentes na resposta:</strong>{" "}
        {p.camposAusentes.length ? p.camposAusentes.map((c) => FIELD_LABELS[c] ?? c).join(", ") : "nenhum dos campos acompanhados"}
      </p>
      <h4>Movimentações ({p.movimentos.length})</h4>
      {p.movimentos.length === 0 ? (
        <p>A fonte não retornou movimentações.</p>
      ) : (
        <div style={{ maxHeight: 360, overflow: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <caption style={{ position: "absolute", left: -9999 }}>Movimentações do processo, da mais recente para a mais antiga</caption>
            <thead>
              <tr>
                <th scope="col" align="left">Data</th>
                <th scope="col" align="left">Código</th>
                <th scope="col" align="left">Descrição</th>
              </tr>
            </thead>
            <tbody>
              {p.movimentos.map((m, i) => (
                <tr key={`${m.data}-${m.codigo}-${i}`}>
                  <td>{formatSourceDate(m.data)}</td>
                  <td>{m.codigo ?? "—"}</td>
                  <td>{m.descricao ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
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
