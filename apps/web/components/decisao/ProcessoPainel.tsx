"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { brDate, daysBetween, isoDay } from "../mission-control/dates";
import s from "../mission-control/mission-control.module.css";
import { useToday } from "../mission-control/useMissions";
import { callApi } from "../prazos/api";
import d from "./decisao.module.css";
import { NIVEL } from "./ProcessosAcompanhados";
import { STATUS_ANALISE, mensagemDeErro, type Geracao, type ProcessoAcompanhado } from "./types";

const POLO: Record<string, string> = { ATIVO: "polo ativo", PASSIVO: "polo passivo", TERCEIRO: "terceiro" };
const DATAJUD: Record<ProcessoAcompanhado["datajud"], string> = {
  CONCLUSIVE: "DataJud coletado",
  PARTIAL: "DataJud parcial",
  NOT_FOUND: "Não encontrado no DataJud",
  NONE: "DataJud ainda não coletado",
};

const novaChave = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

function polos(p: ProcessoAcompanhado): string {
  if (p.polos.length === 0) return "polo não declarado";
  if (p.polos.length > 1) return "polos conflitantes nos vínculos";
  return `representa o ${POLO[p.polos[0]!]}`;
}

function quando(dias: number): string {
  if (dias < 0) return `Vencido há ${-dias} dia${dias < -1 ? "s" : ""}`;
  if (dias === 0) return "Vence hoje";
  return `Vence em ${dias} dia${dias > 1 ? "s" : ""}`;
}

/** Teor opcional: o Orion não guarda teor de publicação (ADR 013). Só vai no corpo deste pedido (risco da camada gratuita: D-042). */
function TeorOpcional({ valor, onMudar }: { valor: { data: string; tipo: string; teor: string }; onMudar: (v: { data: string; tipo: string; teor: string }) => void }) {
  return (
    <details className={d.dobra}>
      <summary>Incluir o teor de uma publicação (opcional)</summary>
      <p className={d.nota}>
        O Orion não guarda o teor das publicações. Se colar aqui, ele vai só nesta análise e não é armazenado. Atenção: a camada gratuita do Gemini pode guardar o conteúdo enviado e usá-lo para treinar modelos (D-042).
      </p>
      <div className={d.campos}>
        <label>
          Data de disponibilização da publicação
          <input type="date" value={valor.data} onChange={(e) => onMudar({ ...valor, data: e.target.value })} />
        </label>
        <label>
          Tipo da publicação
          <input value={valor.tipo} onChange={(e) => onMudar({ ...valor, tipo: e.target.value })} maxLength={120} placeholder="Intimação" />
        </label>
      </div>
      <label className={d.campo}>
        Teor da publicação (opcional)
        <textarea value={valor.teor} onChange={(e) => onMudar({ ...valor, teor: e.target.value })} rows={4} maxLength={20_000} autoComplete="off" />
      </label>
    </details>
  );
}

/**
 * Processo selecionado: primeiro o prazo, depois o que fazer, e um único botão. Um clique monta o contexto com o que o Orion
 * já tem (DataJud, Vínculo de Representação e prazos registrados) e gera a análise.
 */
export function ProcessoPainel({ p, onGerada }: { p: ProcessoAcompanhado; onGerada: (g: Geracao) => void }) {
  const hoje = useToday();
  const [estado, setEstado] = useState<{ kind: "idle" } | { kind: "enviando" } | { kind: "erro"; msg: string } | { kind: "reaproveitada" } | { kind: "gerada"; hora: string }>({ kind: "idle" });
  const [pub, setPub] = useState({ data: "", tipo: "", teor: "" });
  const chave = useRef(novaChave());
  const teorIncompleto = pub.teor.trim() !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(pub.data);
  const n = NIVEL[p.atencao.nivel];
  const dias = p.proximoPrazo && hoje ? daysBetween(isoDay(hoje), p.proximoPrazo.data) : null;

  async function analisar(nova: boolean) {
    if (estado.kind === "enviando" || teorIncompleto) return;
    setEstado({ kind: "enviando" });
    const publications = pub.teor.trim()
      ? [{ publicationRef: `manual-${chave.current.slice(0, 8)}`, availabilityDate: pub.data, communicationType: pub.tipo.trim() || null, text: pub.teor }]
      : [];
    const r = await callApi<Geracao>("POST", "/api/bff/analises", { modo: "ORION", processNumber: p.numeroProcesso, publications, novaAnalise: nova }, { "idempotency-key": chave.current });
    chave.current = novaChave();
    if (!r.ok) {
      setEstado({ kind: "erro", msg: mensagemDeErro(r.status, r.code) });
      return;
    }
    setPub({ data: "", tipo: "", teor: "" });
    setEstado(r.body.reaproveitada ? { kind: "reaproveitada" } : { kind: "gerada", hora: new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) });
    onGerada(r.body);
  }

  return (
    <section className={`${s.card} ${d.painel}`} aria-label="Processo selecionado">
      <div className={s.cardHead}>
        <h2 className={s.cardTitle}>{p.numeroProcesso}</h2>
        <span className={`${s.tag} ${n.tag ?? ""}`}>{n.rotulo}</span>
      </div>

      <div className={`${d.prazo} ${dias === null ? "" : dias < 0 ? d.prazoCrit : dias <= 7 ? d.prazoWarn : ""}`}>
        {p.proximoPrazo ? (
          <>
            <strong>{dias === null ? "Próximo prazo" : quando(dias)}</strong>
            <span>
              {brDate(p.proximoPrazo.data)} · {p.proximoPrazo.confirmado ? "confirmado" : "sugerido pelo motor, a confirmar"}
            </span>
          </>
        ) : (
          <strong>Sem prazo aberto</strong>
        )}
        {p.prazosAConferir ? (
          <Link href="/prazos" className={s.cardLink}>
            {p.prazosAConferir} a conferir em Prazos
          </Link>
        ) : null}
      </div>

      {p.acaoSugerida && (
        <p className={d.acao}>
          <span className={d.sub}>O que fazer (sugestão da IA)</span>
          {p.acaoSugerida.descricao}
        </p>
      )}
      <p className={d.nota}>{[p.classe, p.orgaoJulgador, polos(p)].filter(Boolean).join(" · ")}</p>

      <button type="button" className={`${s.btn} ${d.cta}`} onClick={() => void analisar(false)} disabled={!p.podeAnalisar || estado.kind === "enviando" || teorIncompleto} aria-label={`Analisar com IA o processo ${p.numeroProcesso}`}>
        {estado.kind === "enviando" ? "Analisando…" : "Analisar com IA"}
      </button>
      {!p.podeAnalisar && (
        <p className={d.nota}>
          {p.sigilo === "SEGREDO_DE_JUSTICA" ? "Segredo de justiça: não é enviado à IA (RF09)." : "Análise indisponível: aguardando a confirmação do DataJud. Rode a consulta automática por OAB em Prazos mais tarde."}
        </p>
      )}
      {teorIncompleto && <p className={d.nota}>Informe a data de disponibilização da publicação colada.</p>}
      {estado.kind === "enviando" && <p className={d.nota}>A IA está lendo o processo. Isso pode levar alguns segundos.</p>}
      {estado.kind === "erro" && <p className={d.aviso}>{estado.msg}</p>}
      {estado.kind === "gerada" && (
        <p role="status" className={d.nota}>
          Nova análise gerada às {estado.hora}. Ela está aberta logo abaixo, aguardando sua revisão.
        </p>
      )}
      {estado.kind === "reaproveitada" && (
        <p className={d.nota}>
          Nada mudou nos dados do processo desde a última análise: ela foi reaproveitada (aberta abaixo) sem nova chamada ao Gemini.{" "}
          <button type="button" className={`${s.btn} ${s.btnSec}`} onClick={() => void analisar(true)}>
            Gerar nova análise mesmo assim
          </button>
        </p>
      )}

      {p.podeAnalisar && <TeorOpcional valor={pub} onMudar={setPub} />}
      <details className={d.dobra}>
        <summary>Dados do processo</summary>
        <ul className={d.dados}>
          {p.atencao.motivos.length > 0 && (
            <li>
              Prioridade {n.rotulo.toLowerCase()}: {p.atencao.motivos.join("; ")}
            </li>
          )}
          <li>
            {DATAJUD[p.datajud]} · {p.movimentacoes} movimentações
          </li>
          <li>{`${p.prazosRegistrados} prazo(s) registrado(s)`}</li>
          {p.ultimaAnalise && (
            <li>
              Última análise em {brDate(p.ultimaAnalise.criadaEm.slice(0, 10))} ({STATUS_ANALISE[p.ultimaAnalise.status]})
            </li>
          )}
        </ul>
      </details>
    </section>
  );
}
