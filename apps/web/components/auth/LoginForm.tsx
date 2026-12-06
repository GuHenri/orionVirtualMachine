"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import s from "../../app/login.module.css";
import { landingFor, safeReturnTo, type SessionLike } from "../../lib/routes";
import { friendly, postJson } from "./http";

type LoginBody = { escopo: "TENANT" | "IDENTITY"; onboardingEstado?: SessionLike["onboardingEstado"] };

/** Entrar: só e-mail e senha. O destino (`returnTo`) é validado antes de qualquer redirecionamento. */
export function LoginForm({ returnTo = null }: { returnTo?: string | null }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await postJson<LoginBody>("/api/bff/auth/entrar", { email: email.trim(), password });
    if (!r.ok) {
      setBusy(false);
      setError(friendly(r.code));
      return;
    }
    const session: SessionLike = { escopo: r.body.escopo, onboardingEstado: r.body.onboardingEstado ?? "ACTIVE" };
    const target =
      session.escopo === "IDENTITY"
        ? `/escolher-escritorio${returnTo ? `?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}` : ""}`
        : landingFor(session, returnTo);
    router.replace(target);
    router.refresh();
  }

  return (
    <form className={s.form} onSubmit={onSubmit} aria-label="Entrar" noValidate>
      <label className={s.field}>
        E-mail
        <input className={s.input} name="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      <label className={s.field}>
        Senha
        <input className={s.input} name="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </label>
      {error && (
        <p className={s.status} role="alert">
          {error}
        </p>
      )}
      <button className={s.submit} type="submit" disabled={busy || !email || !password}>
        Entrar
      </button>
      <div className={s.links}>
        <Link className={s.link} href="/recuperar-senha">
          Esqueci minha senha
        </Link>
        <Link className={s.link} href="/cadastro">
          Criar conta
        </Link>
      </div>
    </form>
  );
}
