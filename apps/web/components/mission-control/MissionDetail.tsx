import Link from "next/link";
import { CoverageBadge } from "../legal-explorer/Badges";
import { maskName, maskOab } from "../legal-explorer/privacy";
import { brDate } from "./dates";
import s from "./mission-control.module.css";
import { partiesLabel } from "./MissionQueue";
import type { Mission } from "./types";

const Unset = ({ children }: { children: string }) => <span className={s.unset}>{children}</span>;

/** Essencial visível (título, partes, fonte, ação); o restante fica em "Mais detalhes". */
export function MissionDetail({ mission: m, hidePersonal }: { mission: Mission; hidePersonal: boolean }) {
  const lawyers = m.advogados.map((a) => `${maskName(a.nome, hidePersonal)} — OAB ${maskOab(a.oab, hidePersonal)}/${a.uf ?? "?"}`).join("; ");
  return (
    <aside className={s.detail} aria-label={`Detalhes da missão ${m.id}`}>
      <div className={s.cardHead}>
        <h2 className={s.cardTitle}>Detalhes da publicação</h2>
        <span className={`${s.tag} ${s.tagMute}`} title="A prioridade ainda não é calculada pelo Orion">
          Sem prioridade
        </span>
      </div>

      <div>
        <div className={s.detailTitle}>{m.titulo}</div>
        <div className={s.detailSub}>
          {partiesLabel(m, hidePersonal)} · {m.mascara}
        </div>
        <div className={s.detailSub}>
          {m.fonte.rotulo}, {brDate(m.fonte.data)}
          {m.orgao ? ` · ${m.orgao}` : ""}
        </div>
      </div>

      <div className={s.more}>
        <dl className={s.facts}>
          <dt>Missão</dt>
          <dd>
            {m.id} · {m.tipo}
          </dd>
          <dt>Prazo</dt>
          <dd>
            <Unset>Não calculado</Unset>
          </dd>
          <dt>Responsável</dt>
          <dd>
            <Unset>Não atribuído</Unset>
          </dd>
          <dt>Advogados</dt>
          <dd>{lawyers || <Unset>Não informados</Unset>}</dd>
        </dl>

        <div className={s.coverage} aria-label="Cobertura das outras fontes">
          <span>DataJud</span>
          <CoverageBadge coverage={m.cobertura.datajud} source="datajud" />
          <span>{m.contagens.movimentacoes} mov.</span>
          <span>· Jurisprudência</span>
          <CoverageBadge coverage={m.cobertura.jurisprudencia} source="jurisprudencia" />
          <span>{m.contagens.decisoes} decisão(ões)</span>
        </div>
      </div>

      <div className={s.detailActions}>
        <Link className={`${s.btn} ${s.btnPri}`} href={`/laboratorio/explorador?processo=${encodeURIComponent(m.numeroProcesso)}`}>
          Abrir processo
        </Link>
      </div>
    </aside>
  );
}
