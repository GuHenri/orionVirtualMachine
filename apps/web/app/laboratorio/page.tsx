import { requireSession } from "../../lib/session";
import LaboratorioView from "./LaboratorioView";

export default async function LaboratorioPage() {
  await requireSession("ACTIVE");
  return <LaboratorioView />;
}
