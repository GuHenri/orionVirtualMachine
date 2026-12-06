import { AuthShell } from "../../components/auth/AuthShell";
import { WorkspacePicker } from "../../components/auth/WorkspacePicker";
import { requireSession } from "../../lib/session";

export const metadata = { title: "Escolher escritório — Orion Jurídico" };

export default async function EscolherEscritorioPage({ searchParams }: { searchParams: Promise<{ returnTo?: string }> }) {
  const session = await requireSession("IDENTITY");
  const { returnTo } = await searchParams;
  return (
    <AuthShell title="Escolha o escritório">
      <WorkspacePicker escritorios={session.escopo === "IDENTITY" ? session.escritorios : []} returnTo={typeof returnTo === "string" ? returnTo : null} />
    </AuthShell>
  );
}
