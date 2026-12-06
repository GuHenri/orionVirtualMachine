"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import s from "../../app/login.module.css";
import { landingFor, type SessionLike } from "../../lib/routes";
import { friendly, postJson } from "./http";
import { LogoutButton } from "./LogoutButton";

/** Escolha do escritório, exibida só DEPOIS de autenticar e apenas com os vínculos da própria identidade. */
export function WorkspacePicker({ escritorios, returnTo = null }: { escritorios: { id: string; nome: string; perfil: string }[]; returnTo?: string | null }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function choose(id: string) {
    setBusy(true);
    setError(null);
    const r = await postJson<{ onboardingEstado: SessionLike["onboardingEstado"] }>("/api/bff/auth/escritorios/selecionar", { workspaceId: id });
    if (!r.ok) {
      setBusy(false);
      setError(friendly(r.code));
      return;
    }
    router.replace(landingFor({ escopo: "TENANT", onboardingEstado: r.body.onboardingEstado }, returnTo));
    router.refresh();
  }

  return (
    <div className={s.form}>
      <p className={s.hint}>Escolha o escritório com o qual deseja trabalhar agora.</p>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
        {escritorios.map((w) => (
          <li key={w.id}>
            <button className={s.secondary} style={{ width: "100%", textAlign: "left" }} type="button" disabled={busy} onClick={() => choose(w.id)}>
              {w.nome}
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p className={s.status} role="alert">
          {error}
        </p>
      )}
      <LogoutButton className={s.link} label="Sair" />
    </div>
  );
}
