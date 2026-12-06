import { AuthShell } from "../../components/auth/AuthShell";
import { ForgotPasswordForm } from "../../components/auth/PasswordForms";
import { redirectIfAuthenticated } from "../../lib/session";

export const metadata = { title: "Recuperar senha — Orion Jurídico" };

export default async function RecuperarSenhaPage() {
  await redirectIfAuthenticated();
  return (
    <AuthShell title="Recuperar senha">
      <ForgotPasswordForm />
    </AuthShell>
  );
}
