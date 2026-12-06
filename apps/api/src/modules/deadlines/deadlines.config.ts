/**
 * Interruptores do módulo de prazos. Todos desligados por padrão: os endpoints respondem 403 até que a revisão jurídica e as
 * decisões de LGPD pendentes (Docs/domain/regras-prazos.md) sejam concluídas. Só o literal "true" liga.
 */
export type DeadlinesRuntimeConfig = {
  apiEnabled: boolean;
  /**
   * Libera confirmar, corrigir, descartar e registrar manualmente. SEPARADO de `apiEnabled` e desligado por padrão:
   * o modelo atual não tem autorização por processo (só tenant + capability), então essas ações só podem ser
   * habilitadas depois de decisão documentada (ver D-016 e Docs/domain/regras-prazos.md).
   */
  reviewActionsEnabled: boolean;
  /**
   * Libera o cadastro e a correção de vínculos (advogado monitorado e polo representado), com a capability própria
   * `representation:manage`. INDEPENDENTE de `reviewActionsEnabled`: não confirma nem altera prazos, só fornece evidência
   * para classificar o destinatário. Desligado por padrão (D-021).
   */
  linksEnabled: boolean;
};

export function loadDeadlinesConfig(source: NodeJS.ProcessEnv = process.env): DeadlinesRuntimeConfig {
  return {
    apiEnabled: source.PRAZOS_ENABLED === "true",
    reviewActionsEnabled: source.PRAZOS_REVIEW_ENABLED === "true",
    linksEnabled: source.PRAZOS_LINKS_ENABLED === "true",
  };
}
