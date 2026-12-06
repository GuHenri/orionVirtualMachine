import { missionControlVars } from "@juridico-ia/design-system";
import type { ReactNode } from "react";
import s from "../../app/login.module.css";

/** Moldura das telas públicas e de onboarding, no padrão visual do Orion Jurídico. */
export function AuthShell({ title, children, wide = false }: { title: string; children: ReactNode; wide?: boolean }) {
  return (
    <main className={s.root} style={missionControlVars("navy")}>
      <div className={`${s.card} ${wide ? s.wide : ""}`}>
        <div className={s.brand}>
          <span className={s.mark} aria-hidden="true">
            O
          </span>
          <div>
            <div className={s.name}>Orion Jurídico</div>
            <div className={s.sub}>Controle da missão jurídica</div>
          </div>
        </div>
        <h1 className={s.title}>{title}</h1>
        {children}
      </div>
    </main>
  );
}
