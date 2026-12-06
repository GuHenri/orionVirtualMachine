"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import s from "../../app/login.module.css";
import { friendly, postJson } from "./http";
import { ResendConfirmation } from "./ResendConfirmation";

type State = { kind: "checking" } | { kind: "ok" } | { kind: "failed"; message: string };

/**
 * Confirmação do e-mail. Com `token`, confirma uma única vez (a confirmação é um POST, nunca um GET: leitores de e-mail que
 * abrem links não consomem o token). Sem token, orienta a abrir o e-mail e permite reenviar. Link inválido, expirado ou já
 * usado mostra a mensagem correspondente e a opção de pedir um novo.
 */
export function ConfirmEmailPanel({ token, authenticated = false }: { token: string | null; authenticated?: boolean }) {
  const [state, setState] = useState<State | null>(token ? { kind: "checking" } : null);
  const started = useRef(false);

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    postJson("/api/bff/auth/verificar-email", { token }).then((r) => setState(r.ok ? { kind: "ok" } : { kind: "failed", message: friendly(r.code) }));
  }, [token]);

  if (state?.kind === "checking") return <p className={s.status} role="status">Confirmando seu e-mail…</p>;

  if (state?.kind === "ok") {
    return (
      <div className={s.form}>
        <p className={s.success} role="status">
          E-mail confirmado com sucesso.
        </p>
        <p className={s.hint}>Próxima etapa: entre na sua conta. A busca dos seus processos e prazos começa logo em seguida.</p>
        <Link className={s.submit} href="/login?returnTo=%2Fprazos" style={{ textAlign: "center", textDecoration: "none" }}>
          Entrar para continuar
        </Link>
      </div>
    );
  }

  return (
    <div className={s.form}>
      {state?.kind === "failed" ? (
        <p className={s.status} role="alert">
          {state.message}
        </p>
      ) : (
        <p className={s.hint}>Enviamos um link de confirmação para o seu e-mail. Abra a mensagem e siga o link para continuar. O link vale por 24 horas e só pode ser usado uma vez.</p>
      )}
      <ResendConfirmation authenticated={authenticated} />
      <Link className={s.link} href="/login">
        Voltar para a entrada
      </Link>
    </div>
  );
}
