import { AppShell, PageHeader } from "../../components/mission-control/AppShell";
import theme from "../../components/mission-control/content-theme.module.css";
import { ProcessSearch } from "../../components/pesquisa/ProcessSearch";
import { requireSession } from "../../lib/session";

/** Pesquisa em processos do escritório. A API reconfere sessão, capability e sigilo a cada busca. */
export default async function PesquisaPage() {
  await requireSession("OPERATING");
  return (
    <AppShell active="pesquisa">
      <PageHeader title="Pesquisa" />
      <div className={`${theme.content} ${theme.tight}`}>
        <ProcessSearch />
      </div>
    </AppShell>
  );
}
