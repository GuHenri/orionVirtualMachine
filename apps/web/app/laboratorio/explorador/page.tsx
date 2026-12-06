import Link from "next/link";
import { requireSession } from "../../../lib/session";
import { ExplorerView } from "../../../components/legal-explorer/ExplorerView";
import { AppShell, PageHeader } from "../../../components/mission-control/AppShell";
import theme from "../../../components/mission-control/content-theme.module.css";

export default async function ExploradorPage({ searchParams }: { searchParams: Promise<{ processo?: string }> }) {
  await requireSession("ACTIVE");
  const { processo } = await searchParams;
  // Só aceita número CNJ (dígitos, ponto e hífen): qualquer outro valor é ignorado.
  const initialSelected = processo && /^[\d.-]{20,25}$/.test(processo) ? processo.replace(/[.-]/g, "") : null;
  return (
    <AppShell active="laboratorio">
      <PageHeader
        title="Explorador de processos TJDFT"
        actions={<Link href="/laboratorio">← Laboratório de Integrações</Link>}
      />
      <div className={`${theme.content} ${theme.tight}`}>
        <ExplorerView initialSelected={initialSelected} />
      </div>
    </AppShell>
  );
}
