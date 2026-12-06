import Link from "next/link";

/**
 * Faixa para o caso restrito (D-040): a inscrição informada já foi verificada para outra pessoa, então a conta fica limitada até a revisão.
 * Texto estático (sem dado pessoal); a regra real está na API (capabilities do perfil restrito).
 */
export function DeclaredBanner() {
  return (
    <aside
      role="note"
      aria-label="Inscrição em revisão"
      style={{ background: "var(--mc-tint, #E9EEFB)", color: "var(--mc-ink, #1B2236)", padding: "10px 16px", fontSize: 13, lineHeight: 1.5 }}
    >
      <strong>Inscrição em revisão.</strong> Esta OAB já está vinculada a outra conta. Você pode acompanhar publicações e processos públicos encontrados; confirmar prazos e gerir representação ficam liberados depois da revisão.{" "}
      <Link href="/onboarding/verificacao" style={{ color: "var(--mc-acc, #3F5FC4)" }}>
        Saiba mais
      </Link>
    </aside>
  );
}
