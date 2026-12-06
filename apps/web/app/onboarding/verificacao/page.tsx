import { AuthShell } from "../../../components/auth/AuthShell";
import { OnboardingPanel } from "../../../components/auth/OnboardingPanel";
import { requireSession } from "../../../lib/session";

export const metadata = { title: "Verificação do cadastro — Orion Jurídico" };

export default async function VerificacaoPage() {
  await requireSession("ONBOARDING");
  return (
    <AuthShell title="Verificação do cadastro" wide>
      <OnboardingPanel />
    </AuthShell>
  );
}
