"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRemote, type Remote } from "../legal-explorer/useExplorerData";
import type { OrionError } from "../legal-lab/types";
import { brDate } from "../mission-control/dates";
import { callApi } from "../prazos/api";
import { AlertIcon, CalendarIcon, ClockIcon, DocIcon } from "../mission-control/icons";
import { resumoCarteira } from "../mission-control/IndicadoresDoEscritorio";
import s from "../mission-control/mission-control.module.css";
import { quietButton } from "../mission-control/quiet-button";
import d from "./decisao.module.css";
import { rotuloDeMotivo } from "./motivos";
import { ProcessoPainel } from "./ProcessoPainel";
import { ProcessosAcompanhados, useProcessos } from "./ProcessosAcompanhados";
import { ResultadoAtual, ResultadoLegado } from "./ResultadoAnalise";
import { ACOES_POR_STATUS, STATUS_ANALISE, mensagemDeErro, type AnaliseDetalhe, type ProcessosAcompanhados as DadosCarteira, type AnaliseLista, type AnaliseView, type Consumo, type ContextoUsado } from "./types";

/** O que só a resposta da geração diz (contexto montado e reaproveitamento); guardado em memória nesta sessão. */
type InfoGeracao = { consumo: Consumo | null; contexto?: ContextoUsado; reaproveitada?: boolean };

const POLO_CONTEXTO = { DECLARADO: "polo do vínculo de representação", CONFLITANTE: "polos conflitantes (nenhum usado)", NAO_DECLARADO: "sem polo declarado" } as const;

function NotaDaGeracao({ info, consumo }: { info?: InfoGeracao; consumo: Consumo | null }) {
  const ctx = info?.contexto;
  return (
    <>
      {ctx && (
        <p role="note" style={{ fontSize: 13, ...mut }}>
          Contexto montado pelo Orion: {ctx.movimentacoes.enviadas} de {ctx.movimentacoes.disponiveis} movimentações do DataJud
          {ctx.movimentacoes.meroExpediente ? ` (${ctx.movimentacoes.meroExpediente} de mero expediente omitidas)` : ""}
          {ctx.movimentacoes.foraDoLimite ? `, ${ctx.movimentacoes.foraDoLimite} antigas fora do limite` : ""} · {ctx.publicacoes} publicação(ões) com teor · {ctx.prazosRegistrados} prazo(s)
          registrado(s) · {POLO_CONTEXTO[ctx.polo]} · {ctx.caracteres.toLocaleString("pt-BR")} caracteres.
        </p>
      )}
      {consumo && !info?.reaproveitada && (
        <p role="note" style={{ fontSize: 13, ...mut }}>
          Esta geração consumiu {consumo.totalTokens ?? "?"} tokens do Gemini (entrada {consumo.promptTokens ?? "?"}, saída {consumo.outputTokens ?? "?"}
          {consumo.thinkingTokens ? `, raciocínio ${consumo.thinkingTokens}` : ""}).
        </p>
      )}
    </>
  );
}

/** O que o perfil pode fazer. A API decide de verdade; isto só esconde botões que dariam 403. */
export type Capacidades = { gerar: boolean; revisar: boolean; aprovar: boolean };

const box = { border: "1px solid var(--mc-line, #d5dbe1)", borderRadius: 10, padding: "8px 12px", marginTop: 8 } as const;
const mut = { color: "var(--mc-mut, #5c6570)" } as const;

type Envio = { kind: "idle" } | { kind: "enviando" } | { kind: "erro"; msg: string };

function Falha({ error }: { error: OrionError }) {
  return (
    <div role="alert" style={box}>
      <strong>Não foi possível carregar</strong>
      <p style={{ margin: "4px 0 0" }}>{mensagemDeErro(0, error.code, error.message)}</p>
    </div>
  );
}

function Remoto<T>({ remote, children }: { remote: Remote<T> | null; children: (data: T) => React.ReactNode }) {
  if (!remote || remote.kind === "loading") return <p role="status">Carregando…</p>;
  if (remote.kind === "error") return <Falha error={remote.error} />;
  return <>{children(remote.data)}</>;
}

const novaChave = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

/** Uma movimentação por linha: `AAAA-MM-DD descrição`. Devolve as válidas e o número das linhas com formato errado. */
export function lerMovimentacoes(texto: string): { itens: { refId: string; date: string; description: string }[]; invalidas: number[] } {
  const itens: { refId: string; date: string; description: string }[] = [];
  const invalidas: number[] = [];
  texto.split(/\r?\n/).forEach((linha, i) => {
    if (!linha.trim()) return;
    const m = /^\s*(\d{4}-\d{2}-\d{2})\s+(.{1,500})$/.exec(linha);
    if (!m) invalidas.push(i + 1);
    else itens.push({ refId: `mov-${itens.length + 1}`, date: m[1]!, description: m[2]!.trim() });
  });
  return { itens, invalidas };
}

const POLOS = [
  ["", "Não informado"],
  ["ATIVO", "Polo ativo (autor, exequente, requerente)"],
  ["PASSIVO", "Polo passivo (réu, executado, requerido)"],
  ["TERCEIRO", "Terceiro interessado"],
] as const;

/**
 * Formulário de nova análise. O advogado cola o teor da publicação e, se quiser, as movimentações e o contexto do processo:
 * tudo vai só no corpo do pedido, não é guardado no navegador, e os campos são limpos assim que a análise volta.
 * O sigilo declarado aqui só pode RESTRINGIR: a publicidade vem do cadastro (ADR 016). Camada gratuita: ver o aviso de D-042.
 */
function NovaAnalise({ onCriada }: { onCriada: (analise: AnaliseView, consumo: Consumo | null) => void }) {
  const vazio = { numero: "", disponibilizacao: "", tipo: "", teor: "", sigilo: false, polo: "", classe: "", orgao: "", assuntos: "", movimentacoes: "" };
  const [f, setF] = useState(vazio);
  const [estado, setEstado] = useState<Envio>({ kind: "idle" });
  const chave = useRef(novaChave());
  const numero = f.numero.replace(/\D/g, "");
  const movs = lerMovimentacoes(f.movimentacoes);
  const valido = numero.length > 0 && numero.length <= 25 && /^\d{4}-\d{2}-\d{2}$/.test(f.disponibilizacao) && f.teor.trim().length > 0 && movs.invalidas.length === 0;

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!valido || estado.kind === "enviando") return;
    setEstado({ kind: "enviando" });
    const assuntos = f.assuntos.split(";").map((x) => x.trim()).filter(Boolean).slice(0, 10);
    const ctx = { ...(f.classe.trim() ? { classe: f.classe.trim() } : {}), ...(f.orgao.trim() ? { orgaoJulgador: f.orgao.trim() } : {}), ...(assuntos.length ? { assuntos } : {}) };
    const contexto = Object.keys(ctx).length ? ctx : null;
    const corpo = {
      processNumber: numero,
      confidentiality: f.sigilo ? "RESTRICTED" : "UNKNOWN",
      coverage: { djen: "ok" },
      publications: [{ publicationRef: `manual-${chave.current.slice(0, 8)}`, availabilityDate: f.disponibilizacao, communicationType: f.tipo.trim() || null, text: f.teor }],
      movements: movs.itens,
      decisions: [],
      ...(f.polo ? { representedPole: f.polo } : {}),
      ...(contexto ? { processContext: contexto } : {}),
    };
    const r = await callApi<{ analise: AnaliseView; consumo?: Consumo | null }>("POST", "/api/bff/analises", corpo, { "idempotency-key": chave.current });
    if (!r.ok) {
      setEstado({ kind: "erro", msg: mensagemDeErro(r.status, r.code) });
      return;
    }
    chave.current = novaChave();
    setF(vazio);
    setEstado({ kind: "idle" });
    onCriada(r.body.analise, r.body.consumo ?? null);
  }

  return (
    <form onSubmit={enviar} aria-label="Nova análise com IA" style={box}>
      <p role="note" style={{ marginTop: 0, ...mut }}>
        Cole o teor da publicação e, se tiver, as movimentações. O conteúdo é enviado ao provedor de IA só para esta análise e <strong>não é armazenado</strong> pelo
        Orion. Processos em segredo de justiça ou com sigilo ainda não verificado são bloqueados antes do envio. 
        Atenção: a camada gratuita do Gemini pode guardar o conteúdo enviado e usá-lo para treinar modelos (D-042).
      </p>
      <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        <label>
          Número do processo
          <input value={f.numero} onChange={(e) => setF({ ...f, numero: e.target.value })} inputMode="numeric" autoComplete="off" required />
        </label>
        <label>
          Data de disponibilização (D0)
          <input type="date" value={f.disponibilizacao} onChange={(e) => setF({ ...f, disponibilizacao: e.target.value })} required />
        </label>
        <label>
          Tipo de comunicação (opcional)
          <input value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })} maxLength={120} placeholder="Intimação" />
        </label>
      </div>
      <label style={{ display: "block", marginTop: 8 }}>
        Teor da publicação
        <textarea value={f.teor} onChange={(e) => setF({ ...f, teor: e.target.value })} maxLength={20_000} rows={8} style={{ width: "100%" }} required autoComplete="off" />
      </label>
      <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", marginTop: 8 }}>
        <label>
          Polo que o escritório representa
          <select value={f.polo} onChange={(e) => setF({ ...f, polo: e.target.value })}>
            {POLOS.map(([v, rot]) => (
              <option key={v} value={v}>
                {rot}
              </option>
            ))}
          </select>
        </label>
        <label>
          Classe processual (opcional)
          <input value={f.classe} onChange={(e) => setF({ ...f, classe: e.target.value })} maxLength={200} placeholder="Procedimento Comum Cível" />
        </label>
        <label>
          Órgão julgador (opcional)
          <input value={f.orgao} onChange={(e) => setF({ ...f, orgao: e.target.value })} maxLength={200} />
        </label>
        <label>
          Assuntos (opcional, separados por ;)
          <input value={f.assuntos} onChange={(e) => setF({ ...f, assuntos: e.target.value })} maxLength={600} />
        </label>
      </div>
      <label style={{ display: "block", marginTop: 8 }}>
        Movimentações (opcional, uma por linha: AAAA-MM-DD descrição)
        <textarea
          value={f.movimentacoes}
          onChange={(e) => setF({ ...f, movimentacoes: e.target.value })}
          rows={5}
          style={{ width: "100%" }}
          autoComplete="off"
          placeholder={"2026-03-02 Distribuído por sorteio\n2026-04-22 Juntada de contestação"}
        />
      </label>
      {movs.invalidas.length > 0 && (
        <p role="alert" style={{ margin: "4px 0" }}>
          Movimentações com formato inválido nas linhas {movs.invalidas.join(", ")}. Use AAAA-MM-DD seguido da descrição.
        </p>
      )}
      <label style={{ display: "block", marginTop: 8 }}>
        <input type="checkbox" checked={f.sigilo} onChange={(e) => setF({ ...f, sigilo: e.target.checked })} /> Processo em segredo de justiça
      </label>
      <button type="submit" disabled={!valido || estado.kind === "enviando"} style={{ marginTop: 8 }}>
        {estado.kind === "enviando" ? "Analisando…" : "Gerar análise"}
      </button>
      {estado.kind === "enviando" && <p role="status">A IA está lendo o processo. Isso pode levar alguns segundos.</p>}
      {estado.kind === "erro" && (
        <p role="alert" style={{ marginBottom: 0 }}>
          {estado.msg}
        </p>
      )}
    </form>
  );
}

const ROTULO_ACAO = { aprovar: "Aprovar análise", rejeitar: "Rejeitar análise", publicar: "Publicar análise" } as const;

/** Decisão humana: rejeitar exige justificativa; aprovar e publicar aceitam uma opcional. Cada clique tem sua chave idempotente. */
function Acoes({ a, caps, onDecidida }: { a: AnaliseView; caps: Capacidades; onDecidida: () => void }) {
  const [justificativa, setJustificativa] = useState("");
  const [estado, setEstado] = useState<Envio>({ kind: "idle" });
  const permitidas = ACOES_POR_STATUS[a.status].filter((x) => (x === "rejeitar" ? caps.revisar : caps.aprovar));
  if (!permitidas.length) return null;
  const j = justificativa.trim();

  async function decidir(acao: "aprovar" | "rejeitar" | "publicar") {
    setEstado({ kind: "enviando" });
    const r = await callApi("POST", `/api/bff/analises/${a.id}/${acao}`, j ? { justificativa: j } : {}, { "idempotency-key": novaChave() });
    if (!r.ok) {
      setEstado({ kind: "erro", msg: mensagemDeErro(r.status, r.code) });
      return;
    }
    setJustificativa("");
    setEstado({ kind: "idle" });
    onDecidida();
  }

  return (
    <section aria-label="Decisão humana" style={box}>
      <strong>Sua decisão</strong>
      <p style={{ margin: "4px 0", ...mut }}>A IA só sugere. Aprovar, rejeitar e publicar ficam registrados em seu nome na trilha de auditoria.</p>
      <label style={{ display: "block" }}>
        Justificativa {permitidas.includes("rejeitar") ? "(obrigatória para rejeitar, mín. 10 caracteres)" : "(opcional, mín. 10 caracteres)"}
        <textarea value={justificativa} onChange={(e) => setJustificativa(e.target.value)} rows={2} maxLength={2000} style={{ width: "100%" }} />
      </label>
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        {permitidas.map((acao) => (
          <button
            key={acao}
            type="button"
            className={`${s.btn} ${acao === "rejeitar" ? s.btnSec : d.cta}`}
            onClick={() => void decidir(acao)}
            disabled={estado.kind === "enviando" || (acao === "rejeitar" ? j.length < 10 : j.length > 0 && j.length < 10)}
          >
            {ROTULO_ACAO[acao]}
          </button>
        ))}
      </div>
      {estado.kind === "erro" && <p role="alert">{estado.msg}</p>}
    </section>
  );
}

function Detalhe({ id, caps, info, onMudou }: { id: string; caps: Capacidades; info?: InfoGeracao; onMudou: () => void }) {
  const [versao, setVersao] = useState(0);
  const remote = useRemote<AnaliseDetalhe>(`/api/bff/analises/${id}${versao ? `?_v=${versao}` : ""}`);
  return (
    <section className={s.card} aria-label="Detalhe da análise">
      <Remoto remote={remote}>
        {({ analise: a, trilha }) => {
          const r = a.resultado;
          return (
            <>
              <div className={s.cardHead}>
                <h3 className={s.cardTitle}>
                  <DocIcon /> Análise · {STATUS_ANALISE[a.status]}
                </h3>
              </div>
              <p className={d.nota}>
                Processo {a.numeroProcesso} · gerada em {brDate(a.criadoEm.slice(0, 10))} · sugestão da IA, exige revisão humana
              </p>
              {info?.reaproveitada && (
                <p role="note" className={d.nota}>
                  Análise reaproveitada: o contexto não mudou desde esta geração, então nenhuma nova chamada ao Gemini foi feita.
                </p>
              )}
              {"format" in r ? <ResultadoAtual r={r} prazos={a.prazosProvisorios} /> : <ResultadoLegado r={r} prazos={a.prazosProvisorios} />}
              {r.reviewReasons.length > 0 && (
                <section aria-label="Pontos para revisão" className={d.revisao}>
                  <strong>Pontos para revisão humana</strong>
                  <ul>
                    {r.reviewReasons.map((w) => (
                      <li key={w}>{rotuloDeMotivo(w)}</li>
                    ))}
                  </ul>
                </section>
              )}
              <Acoes
                a={a}
                caps={caps}
                onDecidida={() => {
                  setVersao((v) => v + 1);
                  onMudou();
                }}
              />
              <details className={d.dobra}>
                <summary>Rastreabilidade e trilha</summary>
                <NotaDaGeracao info={info} consumo={info?.consumo ?? a.consumo ?? null} />
                <p className={d.nota}>
                  Modelo {a.rastreabilidade.modeloId} · prompt {a.rastreabilidade.versaoDoPrompt} · hash do insumo {a.rastreabilidade.inputSha256.slice(0, 12)}…
                </p>
                <ol className={d.dados}>
                  {trilha.map((t) => (
                    <li key={t.numero}>
                      {t.acao} ({t.ator === "human" ? "humano" : t.ator}) {t.de ? `${t.de} → ` : ""}
                      {t.para} em {brDate(t.em.slice(0, 10))}
                    </li>
                  ))}
                </ol>
              </details>
            </>
          );
        }}
      </Remoto>
    </section>
  );
}

/** Histórico: só do processo selecionado (quando há análises), com a lista do escritório a um clique. */
function Historico({ remote, processo, aberta, onAbrir }: { remote: Remote<AnaliseLista> | null; processo: string | null; aberta: string | null; onAbrir: (a: AnaliseView) => void }) {
  const [escritorio, setEscritorio] = useState(false);
  const [todas, setTodas] = useState(false);
  return (
    <Remoto remote={remote}>
      {(dados) => {
        if (dados.itens.length === 0) return processo ? null : <p role="status">Nenhuma análise ainda.</p>;
        const geral = !processo || escritorio;
        const itens = geral ? dados.itens : dados.itens.filter((a) => a.numeroProcesso === processo);
        const titulo = geral ? "Análises do escritório" : "Análises deste processo";
        return (
          <section className={s.card} aria-label={titulo}>
            <div className={s.cardHead}>
              <h2 className={s.cardTitle}>
                {titulo} <span className={s.cardCount}>({itens.length})</span>
              </h2>
              {processo && (
                <button type="button" className={s.showMore} style={quietButton} aria-pressed={escritorio} onClick={() => setEscritorio((v) => !v)}>
                  {escritorio ? "Só deste processo" : `Ver todas do escritório (${dados.itens.length})`}
                </button>
              )}
            </div>
            <ul className={d.lista}>
              {(todas ? itens : itens.slice(0, 3)).map((a) => (
                <li key={a.id} aria-current={aberta === a.id ? "true" : undefined}>
                  <button type="button" className={`${d.linha} ${aberta === a.id ? d.atual : ""}`} onClick={() => onAbrir(a)} aria-label={`Abrir análise do processo ${a.numeroProcesso}`}>
                    <span className={d.linhaTexto}>
                      <span className={d.numero}>{geral ? a.numeroProcesso : STATUS_ANALISE[a.status]}</span>
                      {geral && <span className={d.sub}>{STATUS_ANALISE[a.status]}</span>}
                    </span>
                    <span className={d.sub}>{brDate(a.criadoEm.slice(0, 10))}</span>
                  </button>
                </li>
              ))}
            </ul>
            {itens.length > 3 && (
              <button type="button" className={s.showMore} style={quietButton} aria-expanded={todas} onClick={() => setTodas((v) => !v)}>
                {todas ? "Mostrar menos" : "Mostrar todas"}
              </button>
            )}
          </section>
        );
      }}
    </Remoto>
  );
}

function Kpi({ n, rotulo, icone, tom, dica }: { n: number; rotulo: string; icone: React.ReactNode; tom: "crit" | "warn" | "info"; dica?: string }) {
  return (
    <li className={`${s.kpi} ${n > 0 ? s[`kpi_${tom}`] : ""}`} title={dica}>
      <span className={s.kpiIcon}>{icone}</span>
      <span className={s.kpiBody}>
        <strong className={s.kpiNum}>{n}</strong>
        <span className={s.kpiLabel}>{rotulo}</span>
      </span>
    </li>
  );
}

/** Indicadores da carteira (mesma contagem do Mission Control) e a cota diária de análises. */
function IndicadoresDecisao({ itens, cota }: { itens: DadosCarteira["itens"]; cota: DadosCarteira["cota"] }) {
  const r = resumoCarteira(itens);
  return (
    <ul className={`${s.kpis} ${d.indicadores}`} aria-label="Indicadores de decisão">
      <Kpi n={r.urgentes} rotulo="Urgentes" icone={<AlertIcon />} tom="crit" />
      <Kpi n={r.vencidos} rotulo="Prazos vencidos" icone={<ClockIcon />} tom="warn" />
      <Kpi n={r.aConferir} rotulo="Prazos a conferir" icone={<CalendarIcon />} tom="info" />
      <Kpi n={cota.analisesHoje} rotulo={`Análises hoje (de ${cota.limiteDiario})`} icone={<DocIcon />} tom="info" dica={`${cota.tokensHoje.toLocaleString("pt-BR")} de ${cota.limiteDeTokens.toLocaleString("pt-BR")} tokens hoje`} />
    </ul>
  );
}

/** Análise aberta de um processo que não está na lista (manual ou antiga): o painel de processo não aparece. */
const FORA_DA_LISTA = "";

/**
 * `analiseManual`: formulário de colar número e teor. Fora da tela por padrão: a análise parte de um processo que o Orion já
 * tem do advogado. Fica só para testes e diagnóstico.
 */
export function DecisionWorkspace({ caps, destaque = null, analiseManual = false }: { caps: Capacidades; destaque?: string | null; analiseManual?: boolean }) {
  if (!caps.gerar) {
    return (
      <p role="alert" style={box}>
        Seu perfil não tem acesso à análise com IA. Fale com o administrador do escritório.
      </p>
    );
  }
  return <Mesa caps={caps} destaque={destaque} analiseManual={analiseManual} />;
}

/** Lista à esquerda; à direita o processo selecionado, a análise dele e o histórico. */
function Mesa({ caps, destaque, analiseManual }: { caps: Capacidades; destaque: string | null; analiseManual: boolean }) {
  const [aberta, setAberta] = useState<string | null>(null);
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const [geracoes, setGeracoes] = useState<Record<string, InfoGeracao>>({});
  const processos = useProcessos(versao);
  const analises = useRemote<AnaliseLista>(`/api/bff/analises${versao ? `?_v=${versao}` : ""}`);
  const detalheRef = useRef<HTMLDivElement>(null);

  // O processo vindo do link (`destaque`) abre a lista.
  const itens = processos.dados ? [...processos.dados.itens].sort((a, b) => Number(b.numeroProcesso === destaque) - Number(a.numeroProcesso === destaque)) : [];
  const selecionado = escolhido === FORA_DA_LISTA ? null : (itens.find((p) => p.numeroProcesso === escolhido) ?? itens[0] ?? null);
  const analiseId = aberta ?? selecionado?.ultimaAnalise?.id ?? null;

  const abrir = (a: AnaliseView) => {
    setEscolhido(itens.some((p) => p.numeroProcesso === a.numeroProcesso) ? a.numeroProcesso : FORA_DA_LISTA);
    setAberta(a.id);
  };
  const abrirGerada = (a: AnaliseView, info: InfoGeracao) => {
    setGeracoes((g) => ({ ...g, [a.id]: info }));
    abrir(a);
    setVersao((v) => v + 1);
  };
  // A análise abre abaixo do processo: leva a vista até ela (senão parece que "nada mudou").
  useEffect(() => {
    if (aberta) detalheRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }, [aberta]);

  return (
    <>
      {processos.dados && <IndicadoresDecisao itens={processos.dados.itens} cota={processos.dados.cota} />}
      <div className={s.mestre}>
        <div className={d.coluna}>
          <ProcessosAcompanhados
            remote={processos.remote}
            dados={processos.dados ? { ...processos.dados, itens } : null}
            selecionado={selecionado?.numeroProcesso ?? null}
            onSelecionar={(numero) => {
              setEscolhido(numero);
              setAberta(null);
            }}
          />
          {analiseManual && (
            <details>
              <summary>Análise manual (colar o teor de uma publicação)</summary>
              <NovaAnalise onCriada={(a, consumo) => abrirGerada(a, { consumo })} />
            </details>
          )}
        </div>
        <div className={d.coluna} key={selecionado?.numeroProcesso ?? "fora"}>
          {selecionado && <ProcessoPainel key={selecionado.numeroProcesso} p={selecionado} onGerada={(g) => abrirGerada(g.analise, { consumo: g.consumo ?? null, contexto: g.contexto, reaproveitada: g.reaproveitada })} />}
          {analiseId && (
            <div ref={detalheRef}>
              <Detalhe key={analiseId} id={analiseId} caps={caps} info={geracoes[analiseId]} onMudou={() => setVersao((v) => v + 1)} />
            </div>
          )}
          <Historico remote={analises} processo={selecionado?.numeroProcesso ?? null} aberta={analiseId} onAbrir={abrir} />
        </div>
      </div>
    </>
  );
}
