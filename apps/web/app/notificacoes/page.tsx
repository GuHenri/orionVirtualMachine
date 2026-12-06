import { AppShell, PageHeader } from "../../components/mission-control/AppShell";
import theme from "../../components/mission-control/content-theme.module.css";
import { NotificationsInbox } from "../../components/notificacoes/NotificationsInbox";
import { requireSession } from "../../lib/session";

/** Central de notificações (ADR 017): prazos aguardando revisão e, nas próximas fatias, alertas de vencimento. */
export default async function NotificacoesPage() {
  await requireSession("OPERATING");
  return (
    <AppShell active="notificacoes">
      <PageHeader title="Notificações" />
      <div className={theme.content}>
        <NotificationsInbox />
      </div>
    </AppShell>
  );
}
