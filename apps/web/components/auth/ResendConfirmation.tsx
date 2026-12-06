"use client";

import { useState, type FormEvent } from "react";
import s from "../../app/login.module.css";
import { friendly, postJson } from "./http";

/** Reenvio da confirmação de e-mail. A resposta é sempre a mesma (existindo ou não a conta); o servidor limita as tentativas. */
export function ResendConfirmation({ initialEmail = "", authenticated = false }: { initialEmail?: string; authenticated?: boolean }) {
  const [email, setEmail] = useState(initialEmail);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = authenticated
      ? await postJson<{ mensagem: string }>("/api/bff/auth/onboarding/reenviar-confirmacao")
      : await postJson<{ mensagem: string }>("/api/bff/auth/reenviar-confirmacao", { email: email.trim() });
    setBusy(false);
    setMessage(r.ok ? { text: r.body.mensagem, error: false } : { text: friendly(r.code), error: true });
  }

  return (
    <form className={s.form} onSubmit={submit} aria-label="Reenviar confirmação">
      {!authenticated && (
        <label className={s.field}>
          E-mail
          <input className={s.input} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
      )}
      {message && (
        <p className={message.error ? s.status : s.success} role={message.error ? "alert" : "status"}>
          {message.text}
        </p>
      )}
      <button className={s.secondary} type="submit" disabled={busy || (!authenticated && !email)}>
        Reenviar e-mail de confirmação
      </button>
    </form>
  );
}
