"use client";

import { useState } from "react";
import { labBox } from "../legal-lab/LabCommon";
import { CoverageBadge } from "./Badges";
import { DecisionsTab, MovementsTab, PublicationsTab, RawTab, SummaryTab } from "./DetailTabs";
import { useProcessDetail } from "./useExplorerData";
import { SOURCE_LABEL, type ProcessDetail as Detail, type SourceId } from "./types";

type TabId = "resumo" | "movimentacoes" | "publicacoes" | "decisoes" | "originais";
const SOURCES: SourceId[] = ["djen", "datajud", "jurisprudencia"];

function CoverageStrip({ detail }: { detail: Detail }) {
  const issues = SOURCES.filter((s) => detail.cobertura[s].status !== "ok");
  return (
    <div style={{ ...labBox, marginBottom: 12 }} aria-label="Cobertura por fonte">
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        {SOURCES.map((s) => (
          <span key={s} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
            {SOURCE_LABEL[s]} <CoverageBadge coverage={detail.cobertura[s]} source={s} />
          </span>
        ))}
      </div>
      {issues.length > 0 && (
        <ul style={{ margin: "10px 0 0", paddingLeft: 18, fontSize: 13 }}>
          {issues.map((s) => {
            const c = detail.cobertura[s];
            return (
              <li key={s}>
                <strong>{SOURCE_LABEL[s]}:</strong> {c.mensagem}
                {c.httpStatus ? ` (HTTP ${c.httpStatus})` : ""}
                {c.tentativaAnterior ? ` ${c.tentativaAnterior}` : ""}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function ProcessDetail({ numero }: { numero: string }) {
  const remote = useProcessDetail(numero);
  const [tab, setTab] = useState<TabId>("resumo");

  if (!remote || remote.kind === "loading") return <p role="status">Carregando processo…</p>;
  if (remote.kind === "error") {
    return (
      <p role="alert" style={{ color: "var(--mc-hi, var(--color-danger))" }}>
        {remote.error.message} <small>({remote.error.code})</small>
      </p>
    );
  }
  const d = remote.data;
  const tabs: { id: TabId; label: string }[] = [
    { id: "resumo", label: "Resumo" },
    { id: "movimentacoes", label: `Movimentações (${d.movimentacoes.length})` },
    { id: "publicacoes", label: `Publicações (${d.publicacoes.length})` },
    { id: "decisoes", label: `Decisões (${d.decisoes.length})` },
    { id: "originais", label: "Dados originais" },
  ];

  return (
    <section aria-labelledby="detail-title">
      <h2 id="detail-title" style={{ margin: "0 0 8px", fontSize: 16 }}>
        Processo {d.mascara}
      </h2>
      <CoverageStrip detail={d} />
      <div role="tablist" aria-label="Detalhes do processo" style={{ display: "flex", gap: 4, flexWrap: "wrap", borderBottom: "1px solid var(--mc-line, #d5dbe2)" }}>
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            id={`dt-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`dp-${t.id}`}
            onClick={() => setTab(t.id)}
            style={{
              padding: "10px 14px",
              border: 0,
              background: "transparent",
              cursor: "pointer",
              fontWeight: tab === t.id ? 700 : 400,
              borderBottom: tab === t.id ? "3px solid var(--mc-acc, var(--color-primary))" : "3px solid transparent",
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`dp-${tab}`} aria-labelledby={`dt-${tab}`} style={{ paddingTop: 16 }}>
        {tab === "resumo" && <SummaryTab detail={d} />}
        {tab === "movimentacoes" && <MovementsTab detail={d} />}
        {tab === "publicacoes" && <PublicationsTab detail={d} />}
        {tab === "decisoes" && <DecisionsTab detail={d} />}
        {tab === "originais" && <RawTab detail={d} />}
      </div>
    </section>
  );
}
