---
name: cognitive-ui-design
description: >-
  Design e implementação de interfaces Next.js/React em apps/web para as superfícies cognitivas do Orion Jurídico (Mission Control, Cockpit, Decision Workspace).
  USE ao criar ou alterar componentes, páginas, hooks ou BFF routes em apps/web/** e packages/design-system.
  NÃO USE para endpoints puros de backend em apps/api, migrations SQL ou scripts de infraestrutura.
---

# Cognitive UI Design (`apps/web` — Superfícies EAP 1.5.4 a 1.5.6)

Construa interfaces jurídicas cognitivas em `apps/web/**` com contratos tipados (`packages/contracts`), acessibilidade rigorosa e clareza operacional sob risco jurídico.

## 1. As Três Superfícies Cognitivas (EAP)
| Superfície | Código EAP | Obrigatório Exibir |
| :--- | :---: | :--- |
| **Legal Mission Control** | `1.5.4` | Priorização diária com **motivo**, **origem** e **próxima ação** clara (alertas 48h/3 dias, urgências). |
| **Client & Matter Cockpit** | `1.5.5` | Contexto consolidado autorizado do cliente/processo (polos, `CaseMovement`, prazos, `JudicialSecrecy`). |
| **Legal Decision Workspace** | `1.5.6` | Análise fragmentada da decisão + **confirmação humana explícita** + trilha auditável e fontes da IA. |

## 2. Regras de Ouro de Interface e Estado
1. **Progressive Disclosure & 1 CTA Dominante:** Mostre o essencial para a decisão imediata com uma ação primária inequívoca; detalhe secundário fica sob demanda.
2. **Matriz Completa de Estados:** Trate explicitamente `loading`, `empty`, `not_collected`, `stale`, `partial`, `forbidden` (403 explícito — nunca masquerar como vazio), `error`, `invalid_contract` e `ready`.
3. **Zero Duplicação de Regra Crítica:** Cômputo de prazo CPC (`D0->D1->D2`), permissões e controle de **Segredo de Justiça (`RF09`)** vêm do backend (`apps/api` via BFF), nunca recalculados no client.
4. **Trava Humana e Transparência da IA:** Toda ação de **Tomada de Ciência (`RF06`)** ou publicação de `PetitionDraft` (`AIArtifact`) exige confirmação explícita do usuário; IA sempre cita fonte ou declara insuficiência.
5. **Acessibilidade (a11y) & Testes:** Garanta semântica/teclado em tabelas, diálogos e formulários, e teste componentes/estados na costura com Vitest + Testing Library (`apps/web`). Skeletons nunca contam como fluxo operacional entregue.
