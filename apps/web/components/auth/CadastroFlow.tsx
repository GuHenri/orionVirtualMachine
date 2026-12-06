"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { DISCOVERY_NOTICE, OAB_UFS, registerStartSchema } from "@juridico-ia/contracts";
import s from "../../app/login.module.css";
import { friendly, postJson } from "./http";
import { ResendConfirmation } from "./ResendConfirmation";

type Draft = {
  estado: "ENCONTRADO" | "NAO_ENCONTRADO" | "INDISPONIVEL";
  nome: string | null;
  origemNome: "DJEN_REFERENCE" | null;
  aviso: string;
  oab: { numero: string; uf: string };
  textoDaDeclaracao: string;
  versaoDoTexto: string;
  avisoDeBusca: string;
};

type Step = { kind: "form" } | { kind: "confirm"; draft: Draft } | { kind: "sent" };

/**
 * Cadastro em duas telas. Tela 1: somente e-mail, número da OAB, UF e senha (o nome nunca é pedido). Tela 2: o que foi
 * encontrado, com a ORIGEM do nome e a declaração de titularidade (que registra data e versão do texto, mas não prova nada).
 */
export function CadastroFlow() {
  const [step, setStep] = useState<Step>({ kind: "form" });
  const [email, setEmail] = useState("");
  const [oab, setOab] = useState("");
  const [uf, setUf] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submitFirst(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    const parsed = registerStartSchema.safeParse({ email: email.trim(), numeroOab: oab.trim(), uf, password });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[String(issue.path[0] ?? "form")] ??= issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    setBusy(true);
    const r = await postJson<Draft>("/api/bff/auth/cadastro", parsed.data);
    setBusy(false);
    if (!r.ok) {
      setMessage(friendly(r.code));
      return;
    }
    setPassword("");
    setAgreed(false);
    setStep({ kind: "confirm", draft: r.body });
  }

  async function confirm(draft: Draft) {
    setBusy(true);
    setMessage(null);
    const r = await postJson("/api/bff/auth/cadastro/confirmar", { declaracao: true, versaoTexto: draft.versaoDoTexto });
    setBusy(false);
    if (!r.ok) {
      setMessage(friendly(r.code));
      if (r.code === "DRAFT_INVALID") setStep({ kind: "form" });
      return;
    }
    setStep({ kind: "sent" });
  }

  async function notMe() {
    setBusy(true);
    await postJson("/api/bff/auth/cadastro/cancelar");
    setBusy(false);
    setOab("");
    setUf("");
    setAgreed(false);
    setStep({ kind: "form" });
  }

  if (step.kind === "sent") {
    return (
      <div className={s.form}>
        <p className={s.success} role="status">
          Se os dados estiverem corretos, enviamos um e-mail de confirmação para você. Abra o link para continuar o cadastro.
        </p>
        <p className={s.hint}>Depois de confirmar o e-mail, sua conta fica ativa e começamos a buscar seus processos e prazos.</p>
        <ResendConfirmation initialEmail={email} />
        <Link className={s.link} href="/login">
          Ir para a entrada
        </Link>
      </div>
    );
  }

  if (step.kind === "confirm") {
    const d = step.draft;
    const found = d.estado === "ENCONTRADO" && d.nome;
    return (
      <div className={s.form}>
        <div>
          <strong style={{ fontSize: 18 }}>{found ? "Encontramos seu cadastro!" : "Ainda não conseguimos confirmar seu cadastro"}</strong>
          <p className={s.hint}>{found ? "Confira se os dados encontrados na OAB correspondem a você." : "Você pode concluir o cadastro: confirme que a inscrição abaixo é sua e a conta ficará ativa assim que o e-mail for confirmado."}</p>
        </div>
        <div className={s.panel}>
          <dl className={s.dl}>
            {found && (
              <>
                <dt>Nome completo</dt>
                <dd>{d.nome}</dd>
              </>
            )}
            <dt>Número da OAB</dt>
            <dd>{d.oab.numero}</dd>
            <dt>Seccional</dt>
            <dd>OAB/{d.oab.uf}</dd>
          </dl>
          <p className={s.hint}>{d.aviso}</p>
        </div>
        <p className={s.note}>{d.avisoDeBusca || DISCOVERY_NOTICE}</p>
        <label className={s.check}>
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>{d.textoDaDeclaracao}</span>
        </label>
        {message && (
          <p className={s.status} role="alert">
            {message}
          </p>
        )}
        <div className={s.row}>
          <button className={s.submit} type="button" disabled={!agreed || busy} onClick={() => confirm(d)}>
            Confirmar e continuar
          </button>
          <button className={s.secondary} type="button" disabled={busy} onClick={notMe}>
            Não sou essa pessoa
          </button>
        </div>
        <p className={s.hint}>
          Ao continuar, você está ciente do tratamento de dados descrito na{" "}
          <Link className={s.link} href="/privacidade">
            Política de Privacidade
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <form className={s.form} onSubmit={submitFirst} aria-label="Criar conta" noValidate>
      <div className={s.field}>
        <label htmlFor="cad-email">E-mail</label>
        <input id="cad-email" className={s.input} name="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        {errors.email && <p className={s.fieldError} role="alert">{errors.email}</p>}
      </div>
      <div className={s.row}>
        <div className={s.field} style={{ flex: "2 1 160px" }}>
          <label htmlFor="cad-oab">Número da OAB</label>
          <input id="cad-oab" className={s.input} name="numeroOab" inputMode="numeric" autoComplete="off" value={oab} onChange={(e) => setOab(e.target.value)} required />
          {errors.numeroOab && <p className={s.fieldError} role="alert">{errors.numeroOab}</p>}
        </div>
        <div className={s.field} style={{ flex: "1 1 90px" }}>
          <label htmlFor="cad-uf">UF</label>
          <select id="cad-uf" className={s.input} name="uf" value={uf} onChange={(e) => setUf(e.target.value)} required>
            <option value="">UF</option>
            {OAB_UFS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
          {errors.uf && <p className={s.fieldError} role="alert">{errors.uf}</p>}
        </div>
      </div>
      <div className={s.field}>
        <label htmlFor="cad-password">Senha</label>
        <input id="cad-password" className={s.input} name="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <span className={s.hint}>Mínimo de 10 caracteres.</span>
        {errors.password && <p className={s.fieldError} role="alert">{errors.password}</p>}
      </div>
      {message && (
        <p className={s.status} role="alert">
          {message}
        </p>
      )}
      <button className={s.submit} type="submit" disabled={busy}>
        Continuar
      </button>
      <div className={s.links}>
        <Link className={s.link} href="/login">
          Já tenho conta
        </Link>
      </div>
    </form>
  );
}
