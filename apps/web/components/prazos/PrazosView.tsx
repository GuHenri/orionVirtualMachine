"use client";

import { useState, type FormEvent } from "react";
import type { OrionError } from "../legal-lab/types";
import { useLabQuery } from "../legal-lab/useLabQuery";
import { useRemote, type Remote } from "../legal-explorer/useExplorerData";
import d from "../decisao/decisao.module.css";
import { rotuloDeMotivo } from "../decisao/motivos";
import { brDate } from "../mission-control/dates";
import { AlertIcon, CalendarIcon, ClockIcon, DocIcon } from "../mission-control/icons";
import s from "../mission-control/mission-control.module.css";
import { quietButton } from "../mission-control/quiet-button";
import { DecisaoPrazo } from "./DecisaoPrazo";
import { AlertBadge, NaturezaBadge, StatusBadge } from "./PrazoBadges";
import { VinculosView } from "./VinculosView";
import { conditionKindLabel, conditionStateLabel, effectLabel, excludedReasonLabel, marcoLabel, marcoStateLabel, missingFactLabel, POLE_LABEL, RECIPIENT_EXPLAIN, recipientReasonLabel, reviewReasonLabel, TEXT_ADDRESSEE_LABEL } from "./labels";
import {
  ALERT_LABEL,
  NATUREZA_LABEL,
  RECIPIENT_LABEL,
  VALIDATION_LABEL,
  type AvisoInformativo,
  type EvidenciasDestinatario,
  type AlertasResponse,
  type CalendarioResponse,
  type PrazoView,
  type PrazosList,
  type SimulacaoResponse,
  type SimulacaoResultado,
} from "./types";

type Tab = "lista" | "alertas" | "calendario" | "simulador" | "vinculos";
const TABS: { id: Tab; label: string }[] = [
  { id: "lista", label: "Prazos sugeridos" },
  { id: "alertas", label: "Alertas" },
  { id: "calendario", label: "Calendário forense" },
  { id: "simulador", label: "Simulador" },
  { id: "vinculos", label: "Vínculos" },
];

function ErrorBox({ error }: { error: OrionError }) {
  const disabled = error.code === "DEADLINES_DISABLED";
  return (
    <div role="alert" style={{ border: "1px solid var(--mc-line, #d5dbe1)", borderRadius: 8, padding: 12 }}>
      <strong>{disabled ? "Módulo de prazos desligado neste ambiente" : "Não foi possível carregar"}</strong>
      <p style={{ margin: "4px 0 0" }}>
        {disabled ? "O servidor está com PRAZOS_ENABLED desligado. Nada foi calculado nem consultado." : error.message}
        {!disabled && <span style={{ color: "var(--mc-mut, #5c6570)" }}> ({error.code})</span>}
      </p>
    </div>
  );
}

function Remoto<T>({ remote, children }: { remote: Remote<T> | null; children: (data: T) => React.ReactNode }) {
  if (!remote || remote.kind === "loading") return <p role="status">Carregando…</p>;
  if (remote.kind === "error") return <ErrorBox error={remote.error} />;
  return <>{children(remote.data)}</>;
}

/** Motivo retirado da tela por decisão do responsável (D-047); segredo de justiça confirmado continua aparecendo. */
const OCULTOS = new Set(["SIGILO_NAO_VERIFICADO"]);
const motivosVisiveis = (codigos: string[]) => [...new Set(codigos.filter((c) => !OCULTOS.has(c)).map(reviewReasonLabel).filter((x): x is string => x !== null))];

const vencimentoDe = (p: PrazoView) => p.decisao?.vencimento ?? p.calculo.vencimentoSugerido;

/** Uma linha por prazo: processo, vencimento e alerta. Só o que pede atenção aparece embaixo; o resto está no detalhe. */
function PrazoLinha({ p, atual, onOpen }: { p: PrazoView; atual: boolean; onOpen: (id: string) => void }) {
  const barra = p.alerta.level === "VENCIDO" || p.alerta.level === "VENCE_HOJE" ? d.crit : p.alerta.level === "ATE_48H" || p.alerta.level === "ATE_3_DIAS" ? d.warn : "";
  const classe = p.destinatario.classe;
  const pendencias = [
    p.calculo.validacao === "SUGGESTED" ? null : p.calculo.validacao ? VALIDATION_LABEL[p.calculo.validacao] : "Sem cálculo do sistema",
    classe && classe !== "CONFIRMED" && classe !== "PROBABLE" ? RECIPIENT_LABEL[classe] : null,
    p.possuiAvisoInformativo ? "Aviso informativo no detalhe" : null,
  ].filter((x): x is string => x !== null);
  return (
    <li aria-current={atual ? "true" : undefined}>
      <button type="button" className={`${d.linha} ${d.processo} ${barra} ${atual ? d.atual : ""}`} aria-pressed={atual} onClick={() => onOpen(p.id)} aria-label={`Ver cálculo do prazo ${p.processo.mascara}`}>
        <span className={d.numero}>{p.processo.mascara}</span>
        <span className={`${d.numero} ${d.fim}`}>{brDate(vencimentoDe(p))}</span>
        <span className={d.selos}>
          <AlertBadge level={p.alerta.level} days={p.alerta.daysUntilDue} />
          {p.status !== "SUGGESTED" && <StatusBadge status={p.status} />}
          <NaturezaBadge natureza={p.natureza} />
        </span>
        {pendencias.map((x) => (
          <span key={x} className={`${d.sub} ${d.pendencia}`}>
            {x}
          </span>
        ))}
      </button>
    </li>
  );
}

const LIMITE = 5;

function Kpi({ n, rotulo, icone, tom }: { n: number; rotulo: string; icone: React.ReactNode; tom: "crit" | "warn" | "info" }) {
  return (
    <li className={`${s.kpi} ${n > 0 ? s[`kpi_${tom}`] : ""}`}>
      <span className={s.kpiIcon}>{icone}</span>
      <span className={s.kpiBody}>
        <strong className={s.kpiNum}>{n}</strong>
        <span className={s.kpiLabel}>{rotulo}</span>
      </span>
    </li>
  );
}

/** Contagens da lista de prazos sugeridos (só leitura; o cálculo continua no motor). Some se a lista não carregar. */
function IndicadoresPrazos() {
  const remote = useRemote<PrazosList>("/api/bff/prazos");
  if (!remote || remote.kind !== "ready" || !Array.isArray(remote.data?.itens)) return null;
  const itens = remote.data.itens;
  const n = (f: (p: PrazoView) => boolean) => itens.filter(f).length;
  return (
    <ul className={`${s.kpis} ${d.indicadores}`} aria-label="Indicadores de prazos">
      <Kpi n={n((p) => p.alerta.level === "VENCIDO")} rotulo="Vencidos" icone={<AlertIcon />} tom="crit" />
      <Kpi n={n((p) => p.alerta.level === "VENCE_HOJE" || p.alerta.level === "ATE_48H")} rotulo="Vencem em até 48h" icone={<ClockIcon />} tom="warn" />
      <Kpi n={n((p) => p.alerta.level === "ATE_3_DIAS")} rotulo="Vencem em até 3 dias" icone={<CalendarIcon />} tom="info" />
      <Kpi n={n((p) => p.exigeRevisao)} rotulo="Exigem revisão" icone={<DocIcon />} tom="info" />
    </ul>
  );
}

function Lista({ itens, vazio, selecionado, onOpen }: { itens: PrazoView[]; vazio: string; selecionado: string | null; onOpen: (id: string) => void }) {
  const [todos, setTodos] = useState(false);
  if (!itens.length) return <p role="status">{vazio}</p>;
  return (
    <>
      <ul className={d.lista} aria-label="Lista de prazos">
        {(todos ? itens : itens.slice(0, LIMITE)).map((p) => (
          <PrazoLinha key={p.id} p={p} atual={p.id === selecionado} onOpen={onOpen} />
        ))}
      </ul>
      {itens.length > LIMITE && (
        <button type="button" className={s.showMore} style={quietButton} aria-expanded={todos} onClick={() => setTodos((v) => !v)}>
          {todos ? "Mostrar menos" : `Mostrar todos (${itens.length})`}
        </button>
      )}
    </>
  );
}

export function CalculoDetalhe({ r }: { r: SimulacaoResultado }) {
  return (
    <div>
      <p>
        <strong>{VALIDATION_LABEL[r.validationStatus]}.</strong> Vencimento sugerido: <strong>{brDate(r.suggestedDueDate)}</strong> — sugestão para conferência do advogado, nunca prazo definitivo.
      </p>
      {r.alternatives.length > 0 && (
        <div role="note">
          <strong>Dúvida no calendário: dois cenários possíveis.</strong>
          <ul>
            {r.alternatives.map((a) => (
              <li key={a.scenario}>
                {a.scenario === "UNVERIFIED_DAYS_OPEN" ? "Se os dias não comprovados tiveram expediente" : "Se os dias não comprovados não tiveram expediente"}: vencimento {brDate(a.dueDate)} (início {brDate(a.deadlineStartDate)})
              </li>
            ))}
          </ul>
        </div>
      )}
      {r.warnings.length > 0 && (
        <ul aria-label="Avisos">
          {r.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <details className={d.dobra}>
        <summary>Como foi calculado</summary>
      <dl>
        <dt>Disponibilização (D0)</dt>
        <dd>{brDate(r.availabilityDate)}</dd>
        <dt>Publicação (D1)</dt>
        <dd>{brDate(r.publicationDate)}</dd>
        <dt>Início da contagem (D2)</dt>
        <dd>{brDate(r.deadlineStartDate)}</dd>
        <dt>Prazo</dt>
        <dd>
          {r.quantity} {r.unit === "DIAS_UTEIS" ? "dias úteis" : "dias corridos"}
          {r.protractedFrom ? ` — vencimento protraído de ${brDate(r.protractedFrom)}` : ""}
        </dd>
        <dt>Versões</dt>
        <dd>
          {r.calcVersion} · calendário {r.calendarVersion.slice(0, 12)}
        </dd>
      </dl>
      {r.reasons.some((x) => !OCULTOS.has(x)) && <p>Motivos de revisão: {r.reasons.filter((x) => !OCULTOS.has(x)).map(rotuloDeMotivo).join("; ")}</p>}
      {r.excludedDays.length > 0 && (
        <details>
          <summary>Dias não contados ({r.excludedDays.length})</summary>
          <ul>
            {r.excludedDays.map((d) => (
              <li key={d.date}>
                {brDate(d.date)}: {d.reasons.map(excludedReasonLabel).join("; ")}
              </li>
            ))}
          </ul>
        </details>
      )}
      <details>
        <summary>Fundamentos</summary>
        <ul>
          {r.legalBasis.map((b) => (
            <li key={`${b.norm}${b.article}`}>
              {b.norm}, {b.article} — {b.note}
            </li>
          ))}
        </ul>
      </details>
      </details>
    </div>
  );
}

/** Classe do destinatário em linguagem compreensível: o que significa, o que NÃO significa e as evidências usadas. */
function DestinatarioDetalhe({ classe, evidencias }: { classe: string | null; evidencias: EvidenciasDestinatario | null }) {
  if (!classe) return null;
  const yn = (v: boolean | null) => (v === null ? "não aplicável (sem chaveiro ou sem advogado monitorado cadastrado)" : v ? "sim" : "não");
  return (
    <section aria-label="Destinatário do prazo" className={d.caixaFirme}>
      <strong>Destinatário: {RECIPIENT_LABEL[classe as keyof typeof RECIPIENT_LABEL] ?? classe}</strong>
      <p role="note">
        <strong>Destinatário identificado não é prazo confirmado.</strong> O vencimento só passa a ser confirmado por decisão do advogado, e a confirmação de prazos está desabilitada.
      </p>
      <details>
        <summary>O que significa esta classe</summary>
        <p>{RECIPIENT_EXPLAIN[classe] ?? ""}</p>
      </details>
      {evidencias && (
        <details>
          <summary>Evidências usadas</summary>
          <ul>
            <li>Advogado monitorado consta na publicação: {yn(evidencias.identityMatched)}</li>
            <li>Polos dos destinatários na publicação: {(evidencias.recipientPoles ?? []).length ? (evidencias.recipientPoles ?? []).map((p) => POLE_LABEL[p] ?? p).join(", ") : "não informados"}</li>
            <li>A publicação determina o polo representado: {yn(evidencias.polePublicationDetermined)}</li>
            <li>Segundo o texto, a ordem se dirige a: {TEXT_ADDRESSEE_LABEL[evidencias.textAddressee] ?? evidencias.textAddressee}</li>
            <li>Polo declarado por uma pessoa: {evidencias.declarationPresent ? "sim" : "ainda não"}{evidencias.declarationPresent ? `; concorda com a publicação: ${yn(evidencias.declarationConsistent)}` : ""}</li>
            {(evidencias.reasons ?? []).map((r) => (
              <li key={r}>{recipientReasonLabel(r)}</li>
            ))}
          </ul>
          <small>A interpretação dos códigos de polo do DJEN (ativo, passivo, terceiro) ainda não foi confirmada na documentação oficial.</small>
        </details>
      )}
    </section>
  );
}

type PrazoDetalhado = {
  prazo: PrazoView & { calculoCompleto: SimulacaoResultado | null; avisosInformativos?: AvisoInformativo[]; evidenciasDestinatario?: EvidenciasDestinatario | null };
  revisoes: { revision_no?: number; action?: string; created_at?: string }[];
  expectativa?: { condicao: { tipo: string; estado: string }; marco: { esperado: string; estado: string }; aviso: string } | null;
};

/** O que importa primeiro: quanto falta e em que data, sempre dizendo se é sugestão ou data conferida. */
function Vencimento({ p }: { p: PrazoView }) {
  const dias = p.alerta.daysUntilDue;
  const nivel = p.alerta.level;
  const titulo =
    !vencimentoDe(p) ? "Sem vencimento calculado"
    : nivel === "INATIVO" ? ALERT_LABEL[nivel]
    : nivel === "VENCIDO" ? (dias !== null && dias < 0 ? `Vencido há ${-dias} dia${dias < -1 ? "s" : ""}` : "Vencido")
    : dias === 0 ? "Vence hoje"
    : dias !== null ? `Vence em ${dias} dia${dias > 1 ? "s" : ""}`
    : "Vencimento";
  const tom = nivel === "VENCIDO" || nivel === "VENCE_HOJE" ? d.prazoCrit : nivel === "ATE_48H" || nivel === "ATE_3_DIAS" ? d.prazoWarn : "";
  return (
    <div className={`${d.prazo} ${tom}`}>
      <strong>{titulo}</strong>
      {vencimentoDe(p) && (
        <span>{`${brDate(vencimentoDe(p))} · ${NATUREZA_LABEL[p.natureza]}`}</span>
      )}
    </div>
  );
}

function Detalhe({ id, canConfirm = false, onDecidido }: { id: string; canConfirm?: boolean; onDecidido: () => void }) {
  const remote = useRemote<PrazoDetalhado>(`/api/bff/prazos/${id}`);
  return (
    <section className={`${s.card} ${d.painel}`} aria-label="Detalhe do prazo">
      <Remoto remote={remote}>
        {(dados) => {
          if (!dados.prazo) return <p role="status">Detalhe indisponível.</p>;
          const p = dados.prazo;
          const motivos = motivosVisiveis(p.motivosDeRevisao ?? []);
          const revisao = p.motivoDaRevisao && !OCULTOS.has(p.motivoDaRevisao) ? (reviewReasonLabel(p.motivoDaRevisao) ?? p.motivoDaRevisao) : null;
          return (
            <>
              <div className={s.cardHead}>
                <h3 className={s.cardTitle}>Processo {p.processo.mascara}</h3>
                <StatusBadge status={p.status} />
              </div>
              <Vencimento p={p} />
              {revisao && (
                <p role="note" className={d.acao}>
                  Revisão necessária: {revisao}
                </p>
              )}
              {motivos.length > 0 && (
                <section aria-label="Motivos de revisão" className={d.revisao}>
                  <strong>Por que este prazo precisa de conferência</strong>
                  <ul>
                    {motivos.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                </section>
              )}
              {dados.expectativa && (
                <section aria-label="Prazo condicionado" className={d.caixa}>
                  <strong>Prazo condicionado: ainda não começou</strong>
                  <p>
                    Condição: {conditionKindLabel(dados.expectativa.condicao.tipo)} ({conditionStateLabel(dados.expectativa.condicao.estado)}). Marco que inicia a contagem: {marcoLabel(dados.expectativa.marco.esperado)} ({marcoStateLabel(dados.expectativa.marco.estado)}).
                  </p>
                  <p>{dados.expectativa.aviso}</p>
                </section>
              )}
              {(p.avisosInformativos ?? []).map((a) => (
                <section key={a.ruleId} aria-label="Aviso informativo" className={d.caixa}>
                  <strong>Aviso informativo: {a.title}</strong>
                  <p>
                    Isto <strong>não é prazo</strong> nem sugestão de vencimento.
                    {a.potentialWindow?.dueDate ? ` Janela potencial (${a.quantity} dias úteis) até ${brDate(a.potentialWindow.dueDate)}, informativa e condicionada: não representa prazo confirmado.` : " Sem data: faltam fatos que o DJEN não fornece."}
                  </p>
                  <p>O que falta para saber se há prazo:</p>
                  <ul>
                    {a.missingFacts.map((f) => (
                      <li key={f}>{missingFactLabel(f)}</li>
                    ))}
                  </ul>
                </section>
              ))}
              {canConfirm && <DecisaoPrazo prazo={p} onDecidido={onDecidido} />}
              {p.calculoCompleto ? <CalculoDetalhe r={p.calculoCompleto} /> : <p className={d.nota}>Sem cálculo detalhado registrado.</p>}
              <DestinatarioDetalhe classe={p.destinatario.classe} evidencias={p.evidenciasDestinatario ?? null} />
              <p className={d.nota}>Revisões registradas: {dados.revisoes.length}</p>
            </>
          );
        }}
      </Remoto>
    </section>
  );
}

function Calendario() {
  const [ano, setAno] = useState(2026);
  const remote = useRemote<CalendarioResponse>(`/api/bff/prazos/calendario?ano=${ano}`);
  return (
    <div>
      <label>
        Ano{" "}
        <input type="number" min={2000} max={2200} value={ano} onChange={(e) => setAno(Number(e.target.value) || 2026)} />
      </label>
      <Remoto remote={remote}>
        {(c) => (
          <>
            {!c.coberto && <p role="alert">Sem calendário validado para {c.ano}: nenhum prazo é calculado para esse ano (lacuna explícita).</p>}
            {c.coberto && c.provisorio && <p role="alert">Calendário de {c.ano} PROVISÓRIO: a portaria oficial do TJDFT ainda não foi publicada. Só constam datas fixadas em lei; todo prazo que toque esse ano exige conferência e nunca aparece como sugestão validada.</p>}
            {c.years.flatMap((y) => y.caveats.map((v) => <p key={`${y.year}${v}`} role="note">Ressalva {y.year}: {v}</p>))}
            <table>
              <thead>
                <tr>
                  <th>Período</th>
                  <th>Evento</th>
                  <th>Efeito na contagem</th>
                  <th>Efeito no vencimento</th>
                  <th>Base</th>
                </tr>
              </thead>
              <tbody>
                {c.eventos.map((e) => (
                  <tr key={e.id}>
                    <td>{e.dateStart === e.dateEnd ? brDate(e.dateStart) : `${brDate(e.dateStart)} – ${brDate(e.dateEnd)}`}</td>
                    <td>{e.label}</td>
                    <td>{effectLabel(e.countingEffect)}</td>
                    <td>{effectLabel(e.expirationEffect)}</td>
                    <td>{e.legalBasis}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </Remoto>
    </div>
  );
}

function Simulador() {
  const { state, run } = useLabQuery<SimulacaoResponse>("/api/bff/prazos/simulacao");
  const [f, setF] = useState({ availabilityDate: "", quantity: "15", unit: "DIAS_UTEIS" });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run({ availabilityDate: f.availabilityDate, quantity: Number(f.quantity), unit: f.unit, channel: "DIARIO_ELETRONICO", regime: "CIVEL" });
  };
  return (
    <div>
      <p role="note">Simulação com dados informados aqui. Nada é gravado nem consultado em DJEN/DataJud. Escopo: cível, TJDFT, publicação por Diário Eletrônico.</p>
      <form onSubmit={submit} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
        <label>
          Disponibilização no Diário (D0)
          <input type="date" required value={f.availabilityDate} onChange={(e) => setF({ ...f, availabilityDate: e.target.value })} />
        </label>
        <label>
          Quantidade de dias
          <input type="number" min={1} max={365} required value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} />
        </label>
        <label>
          Contagem
          <select value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>
            <option value="DIAS_UTEIS">Dias úteis (CPC art. 219)</option>
            <option value="DIAS_CORRIDOS" disabled>
              Dias corridos (exige norma específica)
            </option>
          </select>
        </label>
        <button type="submit" disabled={state.kind === "loading"}>
          Calcular sugestão
        </button>
      </form>
      {state.kind === "loading" && <p role="status">Calculando…</p>}
      {state.kind === "orion-error" && <ErrorBox error={state.error} />}
      {state.kind === "done" && <CalculoDetalhe r={state.data.resultado} />}
    </div>
  );
}

const VAZIO = {
  lista: "Nenhum prazo sugerido ainda. As sugestões aparecem aqui quando a busca automática pelos seus processos encontra publicações com prazo. Para testar o cálculo sem dados reais, use o Simulador.",
  alertas: "Nenhum alerta no momento.",
};

/**
 * Prazos e alertas em "lista + painel": à esquerda a lista, à direita o prazo selecionado (o primeiro, por padrão).
 * As demais abas usam a largura toda. Remontar (nova `key`) refaz a leitura depois de uma decisão.
 */
function Corpo({ tab, onTab, escolhido, onEscolher, canManageLinks, canConfirm, processo, onDecidido }: { tab: Tab; onTab: (t: Tab) => void; escolhido: string | null; onEscolher: (id: string) => void; canManageLinks: boolean; canConfirm: boolean; processo: string | null; onDecidido: () => void }) {
  const comLista = tab === "lista" || tab === "alertas";
  const url = tab === "alertas" ? "/api/bff/prazos/alertas" : processo ? `/api/bff/prazos?processo=${processo}` : "/api/bff/prazos";
  const remote = useRemote<PrazosList | AlertasResponse>(comLista ? url : null);
  const itens = remote?.kind === "ready" && Array.isArray(remote.data.itens) ? remote.data.itens : [];
  const selecionado = comLista ? (itens.find((p) => p.id === escolhido) ?? itens[0] ?? null) : null;
  return (
    <div className={selecionado ? s.mestre : d.cheio}>
      <div className={d.coluna}>
        <section className={s.card} aria-label="Prazos">
          <div role="tablist" aria-label="Seções de prazos" className={d.abas}>
            {TABS.filter((t) => canManageLinks || t.id !== "vinculos").map((t) => (
              <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => onTab(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
          {tab === "lista" && processo && (
            <p role="note" className={d.nota}>
              Mostrando só os prazos do processo {processo}. <a href="/prazos">Ver todos</a>
            </p>
          )}
          {comLista && (
            <Remoto remote={remote}>{() => <Lista key={tab} itens={itens} selecionado={selecionado?.id ?? null} onOpen={onEscolher} vazio={VAZIO[tab as "lista" | "alertas"]} />}</Remoto>
          )}
          {tab === "calendario" && <Calendario />}
          {tab === "simulador" && <Simulador />}
          {tab === "vinculos" && canManageLinks && <VinculosView />}
        </section>
      </div>
      {selecionado && (
        <div className={d.coluna} key={selecionado.id}>
          <Detalhe id={selecionado.id} canConfirm={canConfirm} onDecidido={onDecidido} />
        </div>
      )}
    </div>
  );
}

export function PrazosView({ canManageLinks = true, canConfirm = false, processo = null }: { canManageLinks?: boolean; canConfirm?: boolean; processo?: string | null } = {}) {
  const [tab, setTab] = useState<Tab>("lista");
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  return (
    <>
      <IndicadoresPrazos key={`kpi-${versao}`} />
      <p role="note" className={d.nota}>
        Tudo nesta tela é <strong>sugestão para conferência do advogado</strong>, não prazo fatal. Calendário sem revisão jurídica; ainda não liberado para produção.
      </p>
      <Corpo
        key={versao}
        tab={tab}
        onTab={(t) => {
          setTab(t);
          setEscolhido(null);
        }}
        escolhido={escolhido}
        onEscolher={setEscolhido}
        canManageLinks={canManageLinks}
        canConfirm={canConfirm}
        processo={processo}
        onDecidido={() => setVersao((v) => v + 1)}
      />
    </>
  );
}
