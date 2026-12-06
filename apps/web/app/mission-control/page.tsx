import { MissionControlView } from "../../components/mission-control/MissionControlView";
import { requireSession } from "../../lib/session";

export default async function MissionControlPage() {
  // Missões vêm de evidências globais do laboratório: só conta ATIVA (nome da OAB confirmado ou verificada). Perfil restrito é levado a /prazos.
  await requireSession("ACTIVE");
  return <MissionControlView />;
}
