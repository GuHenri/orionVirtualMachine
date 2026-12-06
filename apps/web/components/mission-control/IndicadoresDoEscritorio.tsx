import Link from "next/link";
import type { ReactNode } from "react";
import type { ProcessoAcompanhado } from "../decisao/types";
import { AlertIcon, CalendarIcon, ChevronIcon, ClockIcon, DocIcon } from "./icons";
import s from "./mission-control.module.css";

/** Contagens determinísticas da carteira (prazo do motor + DataJud), sem IA. */
export function resumoCarteira(itens: ProcessoAcompanhado[]) {
  return {
    urgentes: itens.filter((p) => p.atencao.nivel === "URGENTE").length,
    vencidos: itens.filter((p) => p.atencao.diasParaVencer !== null && p.atencao.diasParaVencer < 0).length,
    aConferir: itens.reduce((n, p) => n + (p.prazosAConferir ?? 0), 0),
  };
}

type Tom = "crit" | "warn" | "info";

function Card({ n, rotulo, icone, tom, href }: { n: number; rotulo: string; icone: ReactNode; tom: Tom; href: string }) {
  // Cor só quando há algo a tratar: zero fica neutro.
  const cls = `${s.kpi} ${n > 0 ? s[`kpi_${tom}`] : ""}`;
  return (
    <li>
      <Link className={cls} href={href}>
        <span className={s.kpiIcon}>{icone}</span>
        <span className={s.kpiBody}>
          <strong className={s.kpiNum}>{n}</strong>
          <span className={s.kpiLabel}>{rotulo}</span>
        </span>
        <span className={s.kpiGo}>
          <ChevronIcon />
        </span>
      </Link>
    </li>
  );
}

/**
 * Indicadores do topo. "Publicações" vem da fila de missões; os demais, da carteira de processos
 * (indisponível sem acesso à análise: então só as publicações aparecem).
 */
export function IndicadoresDoEscritorio({ publicacoes7d, carteira }: { publicacoes7d: number | null; carteira: ProcessoAcompanhado[] | null }) {
  const r = carteira ? resumoCarteira(carteira) : null;
  return (
    <ul className={s.kpis} aria-label="Indicadores do escritório">
      {r && <Card n={r.urgentes} rotulo="Urgentes" icone={<AlertIcon />} tom="crit" href="/decisao" />}
      {publicacoes7d !== null && <Card n={publicacoes7d} rotulo="Publicações (7 dias)" icone={<DocIcon />} tom="info" href="#publicacoes" />}
      {r && <Card n={r.aConferir} rotulo="Prazos a conferir" icone={<CalendarIcon />} tom="info" href="/prazos" />}
      {r && <Card n={r.vencidos} rotulo="Prazos vencidos" icone={<ClockIcon />} tom="warn" href="/decisao" />}
    </ul>
  );
}
