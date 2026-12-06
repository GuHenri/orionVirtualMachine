"use client";

import { useState } from "react";
import d from "../decisao/decisao.module.css";
import s from "../mission-control/mission-control.module.css";
import { IntegracoesCard, OverviewCards } from "./OverviewCards";
import { PrivacyContext } from "./privacy";
import { ProcessDetail } from "./ProcessDetail";
import { ProcessTable } from "./ProcessTable";
import { useDataset } from "./useExplorerData";

export function ExplorerView({ initialSelected = null }: { initialSelected?: string | null }) {
  const remote = useDataset();
  const [hidePersonal, setHidePersonal] = useState(true);
  const [escolhido, setEscolhido] = useState<string | null>(initialSelected);
  const rows = remote?.kind === "ready" ? remote.data.processos : [];
  const selecionado = escolhido ?? rows[0]?.numero ?? null;

  return (
    <PrivacyContext.Provider value={hidePersonal}>
      {!remote || remote.kind === "loading" ? (
        <p role="status">Carregando dados coletados…</p>
      ) : remote.kind === "error" ? (
        <p role="alert" style={{ color: "var(--mc-hi, var(--color-danger))" }}>
          {remote.error.message} <small>({remote.error.code})</small>
        </p>
      ) : (
        <>
          <OverviewCards overview={remote.data.overview} hidePersonal={hidePersonal} />
          <div className={d.faixa}>
            <IntegracoesCard overview={remote.data.overview} />
            <label className={`${s.card} ${d.privacidade}`} title="Oculta nomes, OAB, teor das publicações e JSON bruto">
              <input type="checkbox" checked={hidePersonal} onChange={(e) => setHidePersonal(e.target.checked)} />
              Modo privacidade
            </label>
          </div>
          <div className={s.mestre}>
            <div className={d.coluna}>
              <ProcessTable rows={rows} selected={selecionado} onSelect={setEscolhido} />
            </div>
            <div className={d.coluna} key={selecionado ?? "nenhum"}>
              {selecionado && (
                <div className={s.card}>
                  <ProcessDetail key={selecionado} numero={selecionado} />
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </PrivacyContext.Provider>
  );
}
