---
name: writing-plans
description: >-
  Transforma designs aprovados em specs e grafos de tarefas em Fatias Verticais (Tracer Bullets) com arestas Blocked by, contratos e códigos EAP.
  USE após brainstorming aprovado (Nível 2/3) ou ao decompor features multi-módulo para execução paralela entre devs/subagentes.
  NÃO USE para edições triviais de 1 arquivo ou para iniciar investigação aberta sem requisitos alinhados.
---

# Writing Plans, Fatias Verticais & Grafo de Tarefas

Decomponha designs alinhados em **Fatias Verticais (*Tracer Bullets*)** independentes para execução paralela entre Gustavo, Ígor e João Gabriel (ou subagentes em worktrees), sem conflitos de merge.

## 1. Regras da Fatia Vertical (Nunca Fatie Horizontalmente)
- **Proibido fatiar por camada** (*"Tarefa 1: tabelas; Tarefa 2: API; Tarefa 3: UI"*). Cada tarefa entrega um caminho estreito mas **completo** (Domínio → Caso de Uso → Adaptador/`pg`/API → UI → Testes na Costura).
- Cada fatia cabe em uma sessão limpa (*Smart Zone*) e produz um entregável demonstrável com testes verdes.
- Refatorações amplas (*Wide Refactors*) seguem **Expand → Migrate → Contract**.

## 2. Grafo de Dependências, Contratos & EAP
- Declare **`Blocked by`** explícito em toda tarefa: itens com `Blocked by: Nenhuma` formam a **Fronteira Inicial (*Ready Frontier*)**.
- Declare blocos **`Interfaces (Consumes / Produces)`** com assinaturas exatas para evitar bloqueios entre devs.
- Vincule o **Código EAP** (`1.5.x` / `1.6.x`), **Costuras (`Seams`)** acordadas e **Fora de Escopo** explícito (protegendo contra *FutureScope*).

## 3. Estrutura Canônica da Tarefa (Zero Placeholders)
- Nunca escreva `"TODO"`, `"TBD"` ou `"tratar erros"`; especifique entrada exata que falha e retorno/erro esperado.
- Salve planos formais Nível 3 em `docs/specs/YYYY-MM-DD-<slug>.md` (ou `Docs/` quando aplicável).
- **Portão Pré-Código (Nível 3):** Acione `adversarial-reviewer` (`opus`/`pro`) para auditar o plano antes de pedir aprovação final ao usuário.
- **Publicação Autônoma no Board:** Após aprovação do plano, acione `github-board-manager` para criar as Issues das fatias verticais e adicioná-las ao `CAMPUSCEUB/projects/125` com labels EAP e Sprint correta.
