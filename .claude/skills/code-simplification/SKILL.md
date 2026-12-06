---
name: code-simplification
description: >-
  Princípios de refatoração pós-Green para clareza, profundidade modular e eliminação de complexidade acidental (Deletion Test, Early Return, YAGNI).
  USE ao simplificar lógica aninhada, remover código morto ou podar abstrações rasas após os testes passarem.
  NÃO USE para adicionar novas funcionalidades, alterar contratos públicos ou durante investigação de bugs sem teste RED.
---

# Code Simplification & Clean Code

Diretrizes cirúrgicas para reduzir complexidade acidental após o teste estar verde, mantendo o código enxuto e legível para humanos e agentes.

## 1. Princípios Norteadores
- **O Teste da Deleção (*Deletion Test*):** Se ao remover uma classe, wrapper ou camada intermediária a complexidade total diminuir (sem duplicar nos chamadores), era um *Middle Man* raso — delete.
- **YAGNI Estrito:** Remova abstrações especulativas, parâmetros opcionais nunca usados e interfaces criadas para apenas 1 implementação sem necessidade de stub/fake em teste (**1 adaptador = costura hipotética**).
- **Cláusulas de Guarda (*Early Return*):** Elimine aninhamento profundo de `if/else`; valide pré-condições e erros no topo e retorne cedo.
- **Nomes do `GLOSSARY.md`:** Se precisar de comentário explicando o que uma variável significa no domínio, renomeie para o termo canônico (`fatalDeadline`, `availabilityDate`, `triageStatus`).
- **Combate a *Data Clumps*:** Se 3+ campos viajam sempre juntos por funções, extraia um tipo coeso de domínio.

## 2. Checklist de Poda Pós-Green
- [ ] Código comentado, imports ociosos ou helpers órfãos removidos (o Git guarda histórico)?
- [ ] Blocos com no máximo 2 níveis de indentação e validação concentrada na fronteira?
- [ ] Nenhuma duplicação de lógica de negócio entre `apps/web` e `apps/api`?
- [ ] Todos os testes nas **Costuras (`Seams`)** continuam 100% verdes após a simplificação?
