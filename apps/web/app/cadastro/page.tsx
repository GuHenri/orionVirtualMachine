import { AuthShell } from "../../components/auth/AuthShell";
import { CadastroFlow } from "../../components/auth/CadastroFlow";
import { redirectIfAuthenticated } from "../../lib/session";

export const metadata = { title: "Criar conta — Orion Jurídico" };

export default async function CadastroPage() {
  await redirectIfAuthenticated();
  return (
    <AuthShell title="Criar conta" wide>
      <CadastroFlow />
    </AuthShell>
  );
}
