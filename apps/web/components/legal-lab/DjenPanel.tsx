"use client";

import d from "../decisao/decisao.module.css";
import s from "../mission-control/mission-control.module.css";
import { useState } from "react";
import { PrivacyContext } from "../legal-explorer/privacy";
import { ProcessDetail } from "../legal-explorer/ProcessDetail";
import { formatCnj, formatSourceDate } from "./format";
import { JsonViewer, labBox, RequestMeta, StateBanner, UpstreamFailureAlert } from "./LabCommon";
import type { DjenCommunication, DjenResponse } from "./types";
import { useLabQuery } from "./useLabQuery";

const POLOS: Record<string, string> = { A: "Ativo", P: "Passivo", T: "Terceiro interessado", D: "Outro destinatário" };

type Form = { numeroOab: string; ufOab: string; nomeAdvogado: string };

export function DjenPanel() {
  // OAB padrão opcional para desenvolvimento: vem de NEXT_PUBLIC_LAB_DEFAULT_OAB/UF (.env.local, ignorado pelo git),
  // para não gravar no código o número de uma pessoa real. Sem a variável, o campo começa vazio.
  const [form, setForm] = useState<Form>({
    numeroOab: process.env.NEXT_PUBLIC_LAB_DEFAULT_OAB?.trim() ?? "",
    ufOab: (process.env.NEXT_PUBLIC_LAB_DEFAULT_UF?.trim() || "DF").toUpperCase(),
    nomeAdvogado: "",
  });
  const { state, run } = useLabQuery<DjenResponse>("/api/bff/lab/djen");
  const [openKey, setOpenKey] = useState<string | null>(null);

  function search(pagina: number) {
    setOpenKey(null);
    // OAB/UF e nome são alternativas: envia apenas o critério preenchido.
    const payload = form.numeroOab ? { numeroOab: form.numeroOab, ufOab: form.ufOab, pagina } : { nomeAdvogado: form.nomeAdvogado, pagina };
    void run(payload);
  }

  return (
    <section aria-labelledby="djen-title">
      <div className={d.bancada}>
      <div className={`${s.card} ${d.consulta}`}>
      <h2 id="djen-title" className={s.cardTitle}>Comunicações — DJEN (TJDFT)</h2>
      <p role="note" style={{ ...labBox, borderColor: "#b26a00" }}>
        <strong>Cobertura parcial:</strong> o DJEN lista apenas processos com comunicação (intimação, citação, edital etc.) publicada; não é a relação completa de
        processos de um advogado. OAB e nome de advogado são dados pessoais (LGPD): consulte apenas com finalidade legítima. Nada é armazenado pelo Orion.
      </p>
      <form
        aria-label="Pesquisar comunicações por advogado"
        onSubmit={(e) => {
          e.preventDefault();
          search(1);
        }}
        style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}
      >
        <label>
          Número da OAB
          <input
            name="numeroOab"
            inputMode="numeric"
            value={form.numeroOab}
            onChange={(e) => setForm({ ...form, numeroOab: e.target.value, nomeAdvogado: "" })}
            style={{ display: "block", width: "100%", padding: 10 }}
          />
        </label>
        <label>
          UF da OAB
          <input
            name="ufOab"
            maxLength={2}
            value={form.ufOab}
            onChange={(e) => setForm({ ...form, ufOab: e.target.value.toUpperCase() })}
            style={{ display: "block", width: "100%", padding: 10 }}
          />
        </label>
        <label>
          …ou nome do advogado
          <input
            name="nomeAdvogado"
            value={form.nomeAdvogado}
            onChange={(e) => setForm({ ...form, nomeAdvogado: e.target.value, numeroOab: "" })}
            style={{ display: "block", width: "100%", padding: 10 }}
          />
        </label>
        <div style={{ alignSelf: "end" }}>
          <button type="submit" disabled={state.kind === "loading"} style={{ padding: "10px 16px", fontWeight: 600 }}>
            Consultar DJEN
          </button>
        </div>
      </form>
      </div>
      <div className={d.resultados}>
      <StateBanner state={state} />
      {state.kind === "done" && <DjenResult data={state.data} onPage={search} openKey={openKey} onToggle={(k) => setOpenKey((cur) => (cur === k ? null : k))} />}
      </div>
      </div>
    </section>
  );
}

function DjenResult({
  data,
  onPage,
  openKey,
  onToggle,
}: {
  data: DjenResponse;
  onPage: (pagina: number) => void;
  openKey: string | null;
  onToggle: (key: string) => void;
}) {
  const { upstream } = data;
  // Os cards abaixo já exibem nomes e OAB sem máscara; o detalhe segue o mesmo padrão (desligado), com a opção de ocultar.
  const [hidePersonal, setHidePersonal] = useState(false);
  const lastPage = data.total === null ? data.pagina : Math.max(1, Math.ceil(data.total / data.itensPorPagina));
  return (
    <div aria-live="polite">
      <RequestMeta upstream={upstream} total={data.total} totalNote={data.totalTruncado ? " (limite da fonte: 10.000)" : undefined} />
      <UpstreamFailureAlert upstream={upstream} />
      {data.foraDoEscopo > 0 && <p role="note">{data.foraDoEscopo} resultado(s) de outro tribunal foram descartados.</p>}
      {!upstream.failure && data.comunicacoes.length === 0 && (
        <p role="status" style={labBox}>
          Nenhuma comunicação do TJDFT encontrada para este critério.
        </p>
      )}
      {data.comunicacoes.some((c) => c.numeroProcesso) && (
        <label style={{ display: "inline-flex", gap: 8, alignItems: "center", margin: "8px 0" }}>
          <input type="checkbox" checked={hidePersonal} onChange={(e) => setHidePersonal(e.target.checked)} />
          Modo privacidade no detalhe do processo (oculta nomes, OAB, teor e JSON bruto)
        </label>
      )}
      <PrivacyContext.Provider value={hidePersonal}>
        {data.comunicacoes.map((c, i) => {
          const key = `${c.id ?? c.numeroProcesso}-${i}`;
          return <CommunicationCard key={key} item={c} open={openKey === key} onToggle={() => onToggle(key)} />;
        })}
      </PrivacyContext.Provider>
      {!upstream.failure && (
        <nav aria-label="Paginação" style={{ display: "flex", gap: 12, alignItems: "center", margin: "16px 0" }}>
          <button type="button" disabled={data.pagina <= 1} onClick={() => onPage(data.pagina - 1)}>
            Anterior
          </button>
          <span>Página {data.pagina}</span>
          <button type="button" disabled={data.pagina >= lastPage} onClick={() => onPage(data.pagina + 1)}>
            Próxima
          </button>
        </nav>
      )}
      <JsonViewer title="Resposta JSON original (página inteira)" data={data.raw} />
    </div>
  );
}

function CommunicationCard({ item: c, open, onToggle }: { item: DjenCommunication; open: boolean; onToggle: () => void }) {
  const numero = c.numeroProcessoMascara ?? formatCnj(c.numeroProcesso);
  return (
    <article style={{ ...labBox, margin: "16px 0" }} aria-label={`Comunicação ${numero}`}>
      <h3 style={{ marginTop: 0 }}>
        {c.numeroProcesso ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-label={`${open ? "Fechar" : "Abrir"} processo ${numero}`}
            style={{ background: "none", border: 0, padding: 0, font: "inherit", fontWeight: 700, color: "var(--mc-acc, var(--color-primary))", cursor: "pointer", textDecoration: "underline" }}
          >
            {numero}
          </button>
        ) : (
          numero
        )}
      </h3>
      {open && c.numeroProcesso && (
        <div style={{ ...labBox, margin: "0 0 16px" }}>
          <p role="note" style={{ fontSize: 13, margin: "0 0 8px", color: "var(--mc-mut, #5c6570)" }}>
            Dados já coletados. Só os processos da coleta têm detalhe; para os demais, use a aba Processos — DataJud.
          </p>
          <ProcessDetail key={c.numeroProcesso} numero={c.numeroProcesso} />
        </div>
      )}
      <dl style={{ display: "grid", gridTemplateColumns: "minmax(140px, 200px) 1fr", gap: "6px 12px", margin: 0 }}>
        <Row label="Tipo" value={[c.tipoComunicacao, c.tipoDocumento].filter(Boolean).join(" / ") || null} />
        <Row label="Disponibilizada em" value={c.dataDisponibilizacao ? formatSourceDate(c.dataDisponibilizacao) : null} />
        <Row label="Órgão" value={c.orgao} />
        <Row label="Classe" value={c.classe} />
      </dl>
      <details style={{ marginTop: 8 }}>
      <summary>Partes, advogados e meio</summary>
      <dl style={{ display: "grid", gridTemplateColumns: "minmax(140px, 200px) 1fr", gap: "6px 12px", margin: "6px 0 0" }}>
        <Row label="Meio" value={c.meio} />
        <Row
          label="Destinatários"
          value={c.destinatarios.length ? c.destinatarios.map((d) => `${d.nome ?? "—"} (${POLOS[d.polo ?? ""] ?? d.polo ?? "polo n/i"})`).join("; ") : null}
        />
        <Row label="Advogados" value={c.advogados.length ? c.advogados.map((a) => `${a.nome ?? "—"} — OAB ${a.oab ?? "?"}/${a.uf ?? "?"}`).join("; ") : null} />
      </dl>
      </details>
      <h4>Teor</h4>
      <p style={{ whiteSpace: "pre-wrap", maxHeight: 220, overflow: "auto" }}>{c.texto ?? <em>não informado</em>}</p>
      {c.link && (
        <p>
          <a href={c.link} target="_blank" rel="noopener noreferrer">
            Abrir inteiro teor na fonte
          </a>
        </p>
      )}
      <JsonViewer title="JSON original desta comunicação" data={c.raw} />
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
