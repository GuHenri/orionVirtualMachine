import Link from "next/link";
import s from "./mission-control.module.css";

/** Atalhos para telas que já existem. */
export function AcoesRapidas({ podeAnalisar }: { podeAnalisar: boolean }) {
  return (
    <section className={s.card} aria-labelledby="mc-acoes-title">
      <h2 className={s.cardTitle} id="mc-acoes-title">
        Ações rápidas
      </h2>
      <nav className={s.quick} aria-label="Atalhos">
        <Link className={s.quickBtn} href="/laboratorio/explorador">
          Consultar processo
        </Link>
        {podeAnalisar && (
          <Link className={s.quickBtn} href="/decisao">
            Analisar com IA
          </Link>
        )}
        <Link className={s.quickBtn} href="/prazos">
          Conferir prazos
        </Link>
      </nav>
    </section>
  );
}
