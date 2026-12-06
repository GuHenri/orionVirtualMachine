import Link from "next/link";
import type { ReactNode } from "react";
import { LogoutButton } from "../auth/LogoutButton";
import { initials } from "./dates";
import { useUnreadCount } from "../notificacoes/useUnreadCount";
import { BellIcon, ClientsIcon, DecisionsIcon, LabIcon, MissionIcon, SearchIcon } from "./icons";
import s from "./mission-control.module.css";
import type { MissionsResponse } from "./types";

const PROFILE: Record<string, string> = { lawyer: "Advogado(a)", tenant_admin: "Administrador(a)" };

function Disabled({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <span className={`${s.navItem} ${s.navItemDisabled}`} aria-disabled="true" title="Em breve: módulo ainda não conectado">
      {icon}
      {label}
    </span>
  );
}

export type ActiveArea = "mission-control" | "laboratorio" | "prazos" | "decisao" | "notificacoes" | "pesquisa";

/** Entrada "Notificações" com o número de não lidas (some quando a contagem não está disponível). */
function NotificationsLink({ active }: { active: boolean }) {
  const unread = useUnreadCount();
  return (
    <Link href="/notificacoes" className={`${s.navItem} ${active ? s.navItemActive : ""}`} aria-current={active ? "page" : undefined}>
      <BellIcon />
      Notificações
      {unread !== null && unread > 0 && (
        <span className={s.navCount} aria-label={`${unread} não lida${unread > 1 ? "s" : ""}`}>
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}

export function Sidebar({
  active,
  session,
  missionCount = null,
  hidePersonal,
  onTogglePrivacy,
}: {
  active: ActiveArea;
  session: MissionsResponse["sessao"] | null;
  missionCount?: number | null;
  /** O controle de privacidade só aparece nas telas que o oferecem. */
  hidePersonal?: boolean;
  onTogglePrivacy?: (hide: boolean) => void;
}) {
  return (
    <aside className={s.sidebar} aria-label="Navegação principal">
      <Link href="/mission-control" className={s.brand}>
        <span className={s.brandMark} aria-hidden="true">
          O
        </span>
        <span>
          <span className={s.brandName} style={{ display: "block" }}>
            Orion Jurídico
          </span>
          <span className={s.brandSub} style={{ display: "block" }}>
            {session?.escritorio ?? "—"}
          </span>
        </span>
      </Link>

      <nav className={s.nav} aria-label="Áreas de trabalho">
        <Link href="/mission-control" className={`${s.navItem} ${active === "mission-control" ? s.navItemActive : ""}`} aria-current={active === "mission-control" ? "page" : undefined}>
          <MissionIcon />
          Mission Control
          {missionCount !== null && <span className={s.navCount}>{missionCount}</span>}
        </Link>
        <Disabled icon={<ClientsIcon />} label="Clientes e assuntos" />
        <Link href="/decisao" className={`${s.navItem} ${active === "decisao" ? s.navItemActive : ""}`} aria-current={active === "decisao" ? "page" : undefined}>
          <DecisionsIcon />
          Decisões
        </Link>
        <Link href="/prazos" className={`${s.navItem} ${active === "prazos" ? s.navItemActive : ""}`} aria-current={active === "prazos" ? "page" : undefined}>
          <DecisionsIcon />
          Prazos
        </Link>
        <NotificationsLink active={active === "notificacoes"} />
        <Link href="/pesquisa" className={`${s.navItem} ${active === "pesquisa" ? s.navItemActive : ""}`} aria-current={active === "pesquisa" ? "page" : undefined}>
          <SearchIcon />
          Pesquisa
        </Link>
        <Link href="/laboratorio" className={`${s.navItem} ${active === "laboratorio" ? s.navItemActive : ""}`} aria-current={active === "laboratorio" ? "page" : undefined}>
          <LabIcon />
          Laboratório
        </Link>
      </nav>

      <div className={s.sidebarFoot}>
        <div className={s.note}>
          <strong>A IA sugere;</strong> a decisão é humana. Toda prioridade traz motivo e fonte.
        </div>
        {onTogglePrivacy && (
          <label className={s.privacy}>
            <input type="checkbox" checked={Boolean(hidePersonal)} onChange={(e) => onTogglePrivacy(e.target.checked)} />
            Modo privacidade
          </label>
        )}
        <div className={s.user}>
          <span className={s.avatar} aria-hidden="true">
            {initials(session?.nome ?? null)}
          </span>
          <div>
            <div className={s.userName}>{session?.nome ?? "Sessão"}</div>
            <div className={s.userRole}>{session?.perfil ? (PROFILE[session.perfil] ?? session.perfil) : ""}</div>
          </div>
        </div>
        <LogoutButton className={s.navItem} label="Sair" />
      </div>
    </aside>
  );
}
