import Link from "next/link";
import { AuthShell } from "../../components/auth/AuthShell";

export const metadata = { title: "Termos de Uso — Orion Jurídico" };

/** RASCUNHO técnico: os termos definitivos dependem de revisão jurídica. */
export default function TermosPage() {
  return (
    <AuthShell title="Termos de Uso" wide>
      <p role="note" style={{ margin: 0, fontSize: 13 }}>
        <strong>Rascunho para revisão jurídica.</strong> Projeto Integrador — Orion Jurídico.
      </p>
      <section style={{ display: "grid", gap: 10, fontSize: 14, lineHeight: 1.6 }}>
        <p>O Orion Jurídico apoia o acompanhamento de publicações e prazos. A IA sugere; a decisão é sempre humana. Nenhum prazo é confirmado e nenhuma ciência é tomada sem confirmação do advogado.</p>
        <p>Você declara ser o titular da inscrição OAB informada. A descoberta de uma publicação não comprova representação processual.</p>
      </section>
      <Link href="/login" style={{ fontSize: 13 }}>
        Voltar
      </Link>
    </AuthShell>
  );
}
