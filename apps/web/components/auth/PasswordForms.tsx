"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { passwordPolicy } from "@juridico-ia/contracts";
import s from "../../app/login.module.css";
import { friendly, postJson } from "./http";

/** Esqueci minha senha: a resposta é a mesma exista ou não a conta (sem enumeração). */
export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await postJson<{ mensagem: string }>("/api/bff/auth/recuperar-senha", { email: email.trim() });
    setBusy(false);
    setMessage(r.ok ? { text: r.body.mensagem, error: false } : { text: friendly(r.code), error: true });
  }

  return (
    <form className={s.form} onSubmit={submit} aria-label="Recuperar senha">
      <label className={s.field}>
        E-mail
        <input className={s.input} name="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      {message && (
        <p className={message.error ? s.status : s.success} role={message.error ? "alert" : "status"}>
          {message.text}
        </p>
      )}
      <button className={s.submit} type="submit" disabled={busy || !email}>
        Enviar instruções
      </button>
      <Link className={s.link} href="/login">
        Voltar para a entrada
      </Link>
    </form>
  );
}

/** Redefinir senha com o token do e-mail (uso único, expira). Todas as sessões antigas são encerradas. */
export function ResetPasswordForm({ token }: { token: string | null }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!token) {
    return (
      <div className={s.form}>
        <p className={s.status} role="alert">
          Link inválido.
        </p>
        <Link className={s.link} href="/recuperar-senha">
          Solicitar um novo link
        </Link>
      </div>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const policy = passwordPolicy.safeParse(password);
    if (!policy.success) return setError(policy.error.issues[0]?.message ?? "Senha inválida");
    if (password !== confirm) return setError("As senhas não conferem");
    setError(null);
    setBusy(true);
    const r = await postJson("/api/bff/auth/redefinir-senha", { token, password });
    setBusy(false);
    if (r.ok) setDone(true);
    else setError(friendly(r.code));
  }

  if (done) {
    return (
      <div className={s.form}>
        <p className={s.success} role="status">
          Senha redefinida. Entre com a nova senha.
        </p>
        <Link className={s.submit} href="/login" style={{ textAlign: "center", textDecoration: "none" }}>
          Ir para a entrada
        </Link>
      </div>
    );
  }

  return (
    <form className={s.form} onSubmit={submit} aria-label="Redefinir senha" noValidate>
      <div className={s.field}>
        <label htmlFor="rst-password">Nova senha</label>
        <input id="rst-password" className={s.input} name="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <span className={s.hint}>Mínimo de 10 caracteres.</span>
      </div>
      <label className={s.field}>
        Repita a nova senha
        <input className={s.input} name="confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
      </label>
      {error && (
        <p className={s.status} role="alert">
          {error}
        </p>
      )}
      <button className={s.submit} type="submit" disabled={busy}>
        Redefinir senha
      </button>
    </form>
  );
}
