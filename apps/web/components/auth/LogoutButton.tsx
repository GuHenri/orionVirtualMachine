"use client";

import { useState } from "react";
import { postJson } from "./http";

/** Logout real: a API revoga a sessão no servidor; depois volta-se ao /login (navegação completa, sem estado em cache). */
export function LogoutButton({ className, label = "Sair" }: { className?: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    await postJson("/api/bff/auth/sair");
    window.location.assign("/login");
  }
  return (
    <button type="button" className={className} disabled={busy} onClick={logout}>
      {label}
    </button>
  );
}
