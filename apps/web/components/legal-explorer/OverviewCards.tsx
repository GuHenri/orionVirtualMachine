import s from "../mission-control/mission-control.module.css";
import d from "../decisao/decisao.module.css";
import { AlertIcon, DocIcon, ClockIcon } from "../mission-control/icons";
import { formatSourceDate } from "../legal-lab/format";
import { labBox } from "../legal-lab/LabCommon";
import { maskName, maskOab } from "./privacy";
import { SOURCE_LABEL, type Overview, type SourceId } from "./types";

const SOURCES: SourceId[] = ["djen", "datajud", "jurisprudencia"];

function Kpi({ n, rotulo, icone, tom, dica, extra }: { n: string; rotulo: string; icone: React.ReactNode; tom: "crit" | "warn" | "info" | "neutro"; dica?: string; extra?: string }) {
  return (
    <li className={`${s.kpi} ${n !== "0" && tom !== "neutro" ? s[`kpi_${tom}`] : ""}`} title={dica}>
      <span className={s.kpiIcon}>{icone}</span>
      <span className={s.kpiBody}>
        <span style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
          <strong className={s.kpiNum}>{n}</strong>
          {extra && <span style={{ fontSize: 12, color: "var(--mc-mut)" }}>{extra}</span>}
        </span>
        <span className={s.kpiLabel}>{rotulo}</span>
      </span>
    </li>
  );
}

/** Linha de indicadores do que já foi coletado (sem consulta nova). O título fica só para leitores de tela. */
export function OverviewCards({ overview, hidePersonal }: { overview: Overview; hidePersonal: boolean }) {
  const n = (v: number) => v.toLocaleString("pt-BR");
  const { consulta } = overview;
  const problemas = SOURCES.reduce((acc, id) => acc + overview.integracoes[id].erro + overview.integracoes[id].timeout + overview.integracoes[id].parcial, 0);
  return (
    <section aria-labelledby="overview-title">
      <h2 id="overview-title" className={s.srOnly}>
        Visão geral
      </h2>
      <ul className={`${s.kpis} ${d.indicadores}`} aria-label="Indicadores da coleta" title={`Coletado em ${formatSourceDate(overview.geradoEm)} (UTC) · OAB ${maskOab(consulta.oab, hidePersonal)}/${consulta.uf ?? "?"}${consulta.nomeAdvogado ? ` — ${maskName(consulta.nomeAdvogado, hidePersonal)}` : ""}`}>
        <Kpi n={n(overview.comunicacoesColetadas)} rotulo="Comunicações (DJEN)" extra={overview.comunicacoesNaFonte !== null ? `de ${n(overview.comunicacoesNaFonte)} na fonte` : undefined} icone={<DocIcon />} tom="info" />
        <Kpi n={n(overview.movimentacoes)} rotulo="Movimentações (DataJud)" icone={<ClockIcon />} tom="neutro" />
        <Kpi n={n(overview.decisoes)} rotulo="Decisões (Jurisprudência)" icone={<DocIcon />} tom="neutro" />
        <Kpi n={n(problemas)} rotulo="Integrações com falha" icone={<AlertIcon />} tom="warn" />
      </ul>
    </section>
  );
}

/** Situação de cada fonte em uma linha; o que falhou fica em destaque. */
export function IntegracoesCard({ overview }: { overview: Overview }) {
  return (
    <section className={s.card} aria-label="Situação das integrações">
      <h2 className={s.cardTitle}>Situação das integrações</h2>
      <div className={s.integracoes} style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 12 }}>
      {SOURCES.map((id) => {
        const x = overview.integracoes[id];
        const problems = x.erro + x.timeout + x.parcial;
        return (
          <div key={id} style={{ borderLeft: "1px solid var(--mc-line)", paddingLeft: 10 }}>
            <strong style={{ fontSize: 14 }}>{SOURCE_LABEL[id]}</strong>
            <div style={{ fontSize: 13 }}>
              {x.ok} de {x.consultas} processos com dados · {x.semDados} sem dados
            </div>
            <div style={{ fontSize: 12, color: problems ? "var(--mc-warn-ink)" : "var(--mc-mut)", fontWeight: problems ? 600 : 400 }}>
              {x.parcial} parcial · {x.erro} erro · {x.timeout} timeout
            </div>
          </div>
        );
      })}
      </div>
    </section>
  );
}
