import { AppShell, PageHeader } from "../../components/mission-control/AppShell";
import theme from "../../components/mission-control/content-theme.module.css";
import { requireSession } from "../../lib/session";
import { DecisionWorkspace } from "../../components/decisao/DecisionWorkspace";

/** Legal Decision Workspace (EAP 1.5.6): análise com IA e decisão humana auditada. A API reconfere cada permissão a cada chamada. */
export default async function DecisaoPage({ searchParams }: { searchParams: Promise<{ processo?: string }> }) {
  const { processo } = await searchParams;
  const destaque = typeof processo === "string" && /^\d{1,25}$/.test(processo) ? processo : null;
  const session = await requireSession("OPERATING");
  const caps = session.escopo === "TENANT" ? session.capacidades : [];
  return (
    <AppShell active="decisao">
      <PageHeader title="Decisões" />
      <div className={`${theme.content} ${theme.tight}`}>
        <DecisionWorkspace destaque={destaque} caps={{ gerar: caps.includes("ai:generate"), revisar: caps.includes("ai:review"), aprovar: caps.includes("ai:approve") }} />
      </div>
    </AppShell>
  );
}
