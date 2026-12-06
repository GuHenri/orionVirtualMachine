"use client";

import Link from "next/link";
import { useState } from "react";
import { AppShell, PageHeader } from "../../components/mission-control/AppShell";
import theme from "../../components/mission-control/content-theme.module.css";
import { DatajudPanel } from "../../components/legal-lab/DatajudPanel";
import { DjenPanel } from "../../components/legal-lab/DjenPanel";
import { JurisprudenciaPanel } from "../../components/legal-lab/JurisprudenciaPanel";
import d from "../../components/decisao/decisao.module.css";

const TABS = [
  { id: "datajud", label: "Processos — DataJud" },
  { id: "jurisprudencia", label: "Jurisprudência — TJDFT" },
  { id: "djen", label: "Comunicações — DJEN" },
] as const;

export default function LaboratorioView() {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("datajud");

  return (
    <AppShell active="laboratorio">
      <PageHeader
        title="Laboratório de Integrações Jurídicas"
        actions={<Link href="/laboratorio/explorador">Abrir o Explorador de processos →</Link>}
      />
      <div className={theme.content}>
        <p role="note" className={d.nota}>
          Prova de conceito do <strong>TJDFT</strong>: consulta direta às fontes oficiais, sem armazenar. Antes de uso comercial, revise os termos do DataJud/TJDFT e a LGPD.
        </p>
        <div>
          <div role="tablist" aria-label="Fontes" style={{ display: "flex", flexWrap: "wrap" }}>
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls={`panel-${t.id}`}
                onClick={() => setTab(t.id)}
                style={{
                  padding: "10px 16px",
                  border: 0,
                  background: "transparent",
                  borderBottom: tab === t.id ? "3px solid var(--mc-acc, var(--color-primary))" : "3px solid transparent",
                  fontWeight: tab === t.id ? 700 : 400,
                  cursor: "pointer",
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
          {TABS.map((t) => (
            <div key={t.id} role="tabpanel" id={`panel-${t.id}`} aria-labelledby={`tab-${t.id}`} hidden={tab !== t.id}>
              {t.id === "datajud" ? <DatajudPanel /> : t.id === "djen" ? <DjenPanel /> : <JurisprudenciaPanel />}
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
