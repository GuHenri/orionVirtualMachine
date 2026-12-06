import { AuthShell } from "../../../components/auth/AuthShell";
import { AdminVerificacoes } from "../../../components/auth/AdminVerificacoes";
import { requireSession } from "../../../lib/session";

export const metadata = { title: "Verificações da OAB — Orion Jurídico" };

/** Exige sessão ativa; quem não é revisor vê "acesso negado" (a API devolve 403), sem ser mandado ao login. */
export default async function AdminVerificacoesPage() {
  await requireSession("OPERATING"); // a API decide quem é revisor (papel de plataforma)
  return (
    <AuthShell title="Verificações da OAB" wide>
      <AdminVerificacoes />
    </AuthShell>
  );
}
