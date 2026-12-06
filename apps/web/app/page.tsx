import { redirect } from "next/navigation";
import { destinationFor } from "../lib/routes";
import { getSession } from "../lib/session";

/** Raiz: leva ao painel (ou à etapa pendente) quem tem sessão e ao login quem não tem. */
export default async function RootPage() {
  const session = await getSession();
  redirect(session ? destinationFor(session) : "/login");
}
