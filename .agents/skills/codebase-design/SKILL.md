---
name: codebase-design
description: >-
  Disciplina de design para Módulos Profundos (Deep Modules), escolha de Costuras (Seams) testáveis e fronteiras do monorepo (MODULE-BOUNDARIES.json).
  USE ao projetar novos módulos, definir interfaces em packages/domain ou apps/api, ou refatorar acoplamento e módulos rasos.
  NÃO USE para pequenas correções cosméticas de texto ou tarefas sem alteração de estrutura modular.
---

# Codebase Design — Deep Modules, Seams & Boundaries

Projete **Módulos Profundos (*Deep Modules*)**: lógica densa escondida atrás de uma **Interface** pequena em uma **Costura (`Seam`)** limpa e testável, preservando as fronteiras de `Docs/architecture/MODULE-BOUNDARIES.json`.

## 1. Vocabulário Canônico
- **Módulo Profundo:** Interface simples (poucos métodos e tipos do domínio) encapsulando regras densas (ex.: cálculo de `FatalDeadline` considerando feriados do TJDFT, ou retry com backoff do coletor DJEN).
- **Costura (`Seam`):** Fronteira pública onde o comportamento é observado pelos testes ou substituído por **Adaptadores** sem alterar o código interno.
- **Alavancagem & Localidade:** Quem chama ganha poder com pouco acoplamento; quem mantém altera uma regra em um único lugar sem *Shotgun Surgery*.

## 2. Quatro Regras Inegociáveis
1. **O Teste da Deleção:** Um módulo só justifica sua existência se remover sua camada espalhar complexidade duplicada nos chamadores.
2. **A Interface é a Superfície de Teste:** Testes automatizados cruzam a **Costura** pública; se você precisa testar métodos privados, a fronteira do módulo está errada.
3. **1 Adaptador = Costura Hipotética; 2 Adaptadores = Costura Real:** Crie portas/interfaces apenas com variação real (ex.: adaptador TJDFT/DataJud real + `InMemory`/fixture para testes).
4. **Fronteiras do Monorepo (`MODULE-BOUNDARIES.json`):** Módulos não importam repositórios de outros módulos diretamente; comunique exclusivamente por interfaces de porta ou eventos (`outbox_events`). Prefira funções puras que retornam valores a efeitos colaterais ocultos.

## 3. Aprofundamento e *Design It Twice*
Para estratégias de refatoração por categoria de dependência (*In-process*, *Local-substitutable*, *Remote/Owned*, *True External*) e comparação paralela de interfaces, consulte:
- [references/deepening-and-design-it-twice.md](references/deepening-and-design-it-twice.md)
