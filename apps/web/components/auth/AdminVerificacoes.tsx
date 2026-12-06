"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import s from "../../app/login.module.css";
import { friendly, getJson, postJson } from "./http";

type Item = { id: string; uf: string; oabFinal: string; nomeReferencia: string | null; emailConfirmado: boolean; evidencias: number; criadoEm: string };
type Detail = {
  id: string;
  status: string;
  uf: string;
  numeroOab: string | null;
  nomeReferencia: string | null;
  origemNome: string;
  emailConfirmado: boolean;
  declaracao: { versao: string | null; em: string | null; comprovaTitularidade: false };
  outrosPedidosParaAMesmaInscricao: number;
  evidencias: { id: string; tipo: string; registradaPorMim: boolean; registradaEm: string; situacao: string | null }[];
  politica: { ok: boolean; violations: string[] };
};

const VIOLATIONS: Record<string, string> = {
  CLAIM_NAO_PENDENTE: "O pedido não está pendente.",
  EMAIL_NAO_CONFIRMADO: "O e-mail do titular ainda não foi confirmado.",
  DECLARACAO_AUSENTE: "Não há declaração registrada.",
  EVIDENCIA_FORTE_AUSENTE: "Falta evidência forte (consulta ao cadastro oficial com situação regular).",
  SITUACAO_IRREGULAR: "Há evidência com situação irregular.",
  NOME_DIVERGENTE_SEM_JUSTIFICATIVA: "O nome do registro difere da referência: justifique a divergência.",
  REVISOR_UNICO: "Quem registrou a evidência não pode ser o único a aprovar: outro revisor deve decidir.",
};

/**
 * Interface administrativa de verificação da titularidade (MVP). A API decide quem é revisor (papel de plataforma) e aplica a
 * política de aprovação; esta tela só apresenta os dados e coleta evidências e decisão. A declaração e o e-mail confirmado
 * NÃO bastam: aprovar exige evidência registrada, justificativa e (por padrão) um segundo revisor. Sem acesso: tela de acesso negado.
 */
export function AdminVerificacoes() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [denied, setDenied] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await getJson<{ itens: Item[] }>("/api/bff/admin/oab-verificacoes");
    if (r.ok) setItems(r.body.itens);
    else if (r.status === 403) setDenied(true);
    else setMessage(friendly(r.code));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function open(id: string) {
    setMessage(null);
    const r = await getJson<Detail>(`/api/bff/admin/oab-verificacoes/${id}`);
    if (r.ok) setDetail(r.body);
    else setMessage(friendly(r.code));
  }

  if (denied) {
    return (
      <p className={s.status} role="alert">
        Acesso negado. Esta área é restrita a revisores de verificação.
      </p>
    );
  }
  if (!items) return <p className={s.status}>{message ?? "Carregando…"}</p>;

  return (
    <div className={s.form}>
      {message && (
        <p className={s.status} role="alert">
          {message}
        </p>
      )}
      {!detail && (
        <table className={s.table}>
          <thead>
            <tr>
              <th>Inscrição</th>
              <th>Nome (referência)</th>
              <th>E-mail</th>
              <th>Evidências</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td colSpan={5}>Nenhuma verificação pendente.</td>
              </tr>
            )}
            {items.map((i) => (
              <tr key={i.id}>
                <td>
                  OAB/{i.uf} {i.oabFinal}
                </td>
                <td>{i.nomeReferencia ?? "—"}</td>
                <td>{i.emailConfirmado ? "Confirmado" : "Pendente"}</td>
                <td>{i.evidencias}</td>
                <td>
                  <button className={s.link} type="button" onClick={() => open(i.id)}>
                    Analisar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {detail && <DetailView detail={detail} onChanged={async (id) => (await open(id), await load())} onClose={() => (setDetail(null), void load())} />}
    </div>
  );
}

function DetailView({ detail, onChanged, onClose }: { detail: Detail; onChanged: (id: string) => Promise<void>; onClose: () => void }) {
  const [nome, setNome] = useState("");
  const [situacao, setSituacao] = useState("REGULAR");
  const [hash, setHash] = useState("");
  const [decisao, setDecisao] = useState("APROVAR");
  const [just, setJust] = useState("");
  const [diverge, setDiverge] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  async function addEvidence(e: FormEvent) {
    e.preventDefault();
    const r = await postJson(`/api/bff/admin/oab-verificacoes/${detail.id}/evidencias`, {
      tipo: "REVIEWER_OFFICIAL_CONSULT",
      consultadoEm: new Date().toISOString(),
      nomeNoRegistro: nome.trim(),
      situacao,
      hashRegistro: hash.trim().toLowerCase(),
    });
    if (r.ok) {
      setMessage({ text: "Evidência registrada.", error: false });
      setNome("");
      setHash("");
      await onChanged(detail.id);
    } else setMessage({ text: friendly(r.code), error: true });
  }

  async function decide(e: FormEvent) {
    e.preventDefault();
    const r = await postJson<{ status: string }>(`/api/bff/admin/oab-verificacoes/${detail.id}/decisao`, { decisao, justificativa: just.trim(), ...(diverge.trim() ? { divergenciaNome: diverge.trim() } : {}) });
    if (r.ok) {
      setMessage({ text: `Decisão registrada: ${r.body.status}.`, error: false });
      onClose();
    } else setMessage({ text: friendly(r.code), error: true });
  }

  return (
    <div className={s.form}>
      <div className={s.panel}>
        <dl className={s.dl}>
          <dt>Inscrição</dt>
          <dd>
            OAB/{detail.uf} {detail.numeroOab ?? "indisponível"}
          </dd>
          <dt>Nome (referência)</dt>
          <dd>{detail.nomeReferencia ?? "—"}</dd>
          <dt>E-mail</dt>
          <dd>{detail.emailConfirmado ? "Confirmado" : "Pendente"}</dd>
          <dt>Declaração</dt>
          <dd>Registrada ({detail.declaracao.versao ?? "—"}); não comprova titularidade</dd>
          <dt>Outros pedidos</dt>
          <dd>{detail.outrosPedidosParaAMesmaInscricao} para a mesma inscrição</dd>
        </dl>
        <p className={s.hint}>Consulte a inscrição no cadastro oficial da OAB e registre abaixo o que encontrou. Não há integração automática disponível.</p>
        <strong>Evidências</strong>
        <ul>
          {detail.evidencias.length === 0 && <li>Nenhuma.</li>}
          {detail.evidencias.map((v) => (
            <li key={v.id}>
              {v.tipo} · situação {v.situacao ?? "—"} {v.registradaPorMim ? "(registrada por você)" : ""}
            </li>
          ))}
        </ul>
        {!detail.politica.ok && (
          <ul aria-label="Pendências da política">
            {detail.politica.violations.map((v) => (
              <li key={v}>{VIOLATIONS[v] ?? v}</li>
            ))}
          </ul>
        )}
      </div>

      <form className={s.form} onSubmit={addEvidence} aria-label="Registrar evidência">
        <strong>Registrar consulta ao cadastro oficial</strong>
        <label className={s.field}>
          Nome conforme o registro
          <input className={s.input} value={nome} onChange={(e) => setNome(e.target.value)} required minLength={3} />
        </label>
        <label className={s.field}>
          Situação
          <select className={s.input} value={situacao} onChange={(e) => setSituacao(e.target.value)}>
            <option value="REGULAR">Regular</option>
            <option value="IRREGULAR">Irregular</option>
            <option value="OUTRA">Outra</option>
          </select>
        </label>
        <label className={s.field}>
          SHA-256 do registro consultado (captura arquivada)
          <input className={s.input} value={hash} onChange={(e) => setHash(e.target.value)} required pattern="[0-9a-fA-F]{64}" />
        </label>
        <button className={s.secondary} type="submit">
          Registrar evidência
        </button>
      </form>

      <form className={s.form} onSubmit={decide} aria-label="Decidir">
        <strong>Decisão</strong>
        <label className={s.field}>
          Decisão
          <select className={s.input} value={decisao} onChange={(e) => setDecisao(e.target.value)}>
            <option value="APROVAR">Aprovar titularidade</option>
            <option value="REJEITAR">Rejeitar</option>
          </select>
        </label>
        <label className={s.field}>
          Justificativa (mínimo de 20 caracteres)
          <textarea className={s.input} value={just} onChange={(e) => setJust(e.target.value)} required minLength={20} rows={3} />
        </label>
        <label className={s.field}>
          Justificativa da divergência de nome (se houver)
          <textarea className={s.input} value={diverge} onChange={(e) => setDiverge(e.target.value)} rows={2} />
        </label>
        <div className={s.row}>
          <button className={s.submit} type="submit">
            Registrar decisão
          </button>
          <button className={s.secondary} type="button" onClick={onClose}>
            Voltar
          </button>
        </div>
      </form>
      {message && (
        <p className={message.error ? s.status : s.success} role={message.error ? "alert" : "status"}>
          {message.text}
        </p>
      )}
    </div>
  );
}
