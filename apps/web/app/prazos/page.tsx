import { AppShell, PageHeader } from "../../components/mission-control/AppShell";
import theme from "../../components/mission-control/content-theme.module.css";
import { requireSession } from "../../lib/session";
import { DeclaredBanner } from "../../components/auth/DeclaredBanner";
import { PrazosComBusca } from "../../components/prazos/PrazosComBusca";

export default async function PrazosPage({ searchParams }: { searchParams: Promise<{ processo?: string }> }) {
  const { processo } = await searchParams;
  const filtro = typeof processo === "string" && /^\d{1,25}$/.test(processo) ? processo : null;
  const session = await requireSession("OPERATING");
  const tenant = session.escopo === "TENANT" ? session : null;
  const declared = tenant?.nivelDeIdentidade === "AUTODECLARADA";
  return (
    <AppShell active="prazos">
      <PageHeader title="Prazos processuais" />
      <div className={`${theme.content} ${theme.tight}`}>
        {declared && <DeclaredBanner />}
        <PrazosComBusca
          processo={filtro}
          withDiscovery={Boolean(tenant)}
          canManageLinks={tenant?.capacidades.includes("representation:manage") ?? false}
          canConfirm={tenant?.capacidades.includes("deadline:confirm") ?? false}
        />
      </div>
    </AppShell>
  );
}
