import { AuthShell } from "../../components/auth/AuthShell";
import { ConfirmEmailPanel } from "../../components/auth/ConfirmEmailPanel";
import { getSession } from "../../lib/session";

export const metadata = { title: "Confirmar e-mail — Orion Jurídico" };

/** Pública (o link do e-mail abre sem sessão); se houver sessão, o reenvio usa a própria conta. */
export default async function ConfirmarEmailPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const session = await getSession();
  return (
    <AuthShell title="Confirme seu e-mail">
      <ConfirmEmailPanel token={typeof token === "string" ? token : null} authenticated={session?.escopo === "TENANT"} />
    </AuthShell>
  );
}
