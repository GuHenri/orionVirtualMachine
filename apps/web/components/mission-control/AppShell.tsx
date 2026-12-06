"use client";

import { missionControlVars, type MissionControlTheme } from "@juridico-ia/design-system";
import type { ReactNode } from "react";
import { useRemote } from "../legal-explorer/useExplorerData";
import s from "./mission-control.module.css";
import { Sidebar, type ActiveArea } from "./Sidebar";
import type { MissionsResponse } from "./types";

type Session = MissionsResponse["sessao"];

/**
 * Casca do design novo (sidebar + área principal) usada por todas as páginas autenticadas.
 * `session` indefinido = busca a sessão em /api/bff/auth/sessao (não depende do laboratório nem da flag dele);
 * `null` = sem sessão (ainda carregando).
 */
export function AppShell({
  active,
  children,
  session,
  missionCount,
  privacy,
  theme = "navy",
}: {
  active: ActiveArea;
  children: ReactNode;
  session?: Session | null;
  missionCount?: number | null;
  privacy?: { hide: boolean; onToggle: (hide: boolean) => void };
  theme?: MissionControlTheme;
}) {
  const fetched = useRemote<{ nome?: string | null; escritorio?: string | null; perfil?: string | null }>(session === undefined ? "/api/bff/auth/sessao" : null);
  const current =
    session !== undefined
      ? session
      : fetched && fetched.kind === "ready"
        ? { nome: fetched.data.nome ?? null, escritorio: fetched.data.escritorio ?? null, perfil: fetched.data.perfil ?? null }
        : null;

  return (
    <div className={s.root} style={missionControlVars(theme)}>
      <div className={s.shell}>
        <Sidebar active={active} session={current} missionCount={missionCount} hidePersonal={privacy?.hide} onTogglePrivacy={privacy?.onToggle} />
        <main className={s.main}>{children}</main>
      </div>
    </div>
  );
}

/** Cabeçalho de página do design: linha de contexto, título, descrição curta opcional e ações/meta à direita. */
export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: ReactNode; title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className={s.header}>
      <div>
        {eyebrow && <div className={s.eyebrow}>{eyebrow}</div>}
        <h1 className={s.title}>{title}</h1>
        {description && <p className={s.headerDesc}>{description}</p>}
      </div>
      {actions}
    </header>
  );
}
