import { AuthShell } from "../../components/auth/AuthShell";
import { LoginForm } from "../../components/auth/LoginForm";
import { redirectIfAuthenticated } from "../../lib/session";

export const metadata = { title: "Entrar — Orion Jurídico" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ returnTo?: string }> }) {
  await redirectIfAuthenticated();
  const { returnTo } = await searchParams;
  return (
    <AuthShell title="Entrar">
      <LoginForm returnTo={typeof returnTo === "string" ? returnTo : null} />
    </AuthShell>
  );
}
