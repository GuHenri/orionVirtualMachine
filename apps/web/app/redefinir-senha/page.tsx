import { AuthShell } from "../../components/auth/AuthShell";
import { ResetPasswordForm } from "../../components/auth/PasswordForms";

export const metadata = { title: "Redefinir senha — Orion Jurídico" };

export default async function RedefinirSenhaPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <AuthShell title="Redefinir senha">
      <ResetPasswordForm token={typeof token === "string" ? token : null} />
    </AuthShell>
  );
}
