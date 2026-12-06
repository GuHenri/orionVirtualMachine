"use client";

import { useCallback, useState } from "react";
import { AutoDiscovery } from "../auth/AutoDiscovery";
import { PrazosView } from "./PrazosView";

/** Prazos com a busca automática acima: quando a busca termina, a lista é recarregada (sem a pessoa precisar atualizar a página). */
export function PrazosComBusca({ canManageLinks, canConfirm = false, withDiscovery, processo = null }: { canManageLinks: boolean; canConfirm?: boolean; withDiscovery: boolean; processo?: string | null }) {
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return (
    <>
      {withDiscovery && <AutoDiscovery onFinished={reload} />}
      <PrazosView key={version} canManageLinks={canManageLinks} canConfirm={canConfirm} processo={processo} />
    </>
  );
}
