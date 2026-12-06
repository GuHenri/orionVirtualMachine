# Deepening Modules & Design It Twice

Guia de referência da skill [`codebase-design`](../SKILL.md) para aprofundar agrupamentos de módulos rasos e comparar designs de interfaces usando subagentes paralelos.

---

## 1. Categorias de Dependência para Aprofundamento (*Deepening*)

Ao avaliar um conjunto de módulos para aprofundamento, classifique suas dependências. A categoria determina onde a **Costura (`Seam`)** deve ficar e como o módulo será testado:

### Categoria 1: In-Process (Puro Domínio / Memória)
- **O que é:** Computação pura, regras de negócio sem I/O (ex.: cálculo de **Prazo Fatal** `D0 -> D1 -> D2` dado um calendário forense, validação de transições de **Status de Triagem**).
- **Como aprofundar:** Funda módulos fragmentados e teste diretamente pela interface pública. Nenhum adaptador ou mock é necessário.

### Categoria 2: Local-Substitutable (Substituível Localmente)
- **O que é:** Dependências que possuem substitutos reais leves em ambiente de teste (ex.: SQLite em memória / PGLite / Testcontainers para banco de dados, sistema de arquivos em memória).
- **Como aprofundar:** Teste o módulo profundo usando o substituto local rodando na suíte de testes. A costura é interna ao módulo.

### Categoria 3: Remote but Owned (Portas & Adaptadores Internos)
- **O que é:** Serviços próprios que cruzam fronteira de rede ou processo (ex.: fila assíncrona de processamento de publicações).
- **Como aprofundar:** Defina uma **Interface (`Port`)** na costura. Implemente um adaptador real para produção e um adaptador `InMemory` para a suíte de testes.

### Categoria 4: True External (Sistemas de Terceiros: TJDFT, PJe, Claude/Gemini API)
- **O que é:** Serviços externos fora do controle da equipe (`RF01`, `RF02`, `RF07`).
- **Como aprofundar:** O módulo de caso de uso recebe a dependência externa como uma **Interface (`Port`)** injetada na costura. A produção usa o adaptador real (`TjdftSoapAdapter`, `ClaudeDecisionParserAdapter`) com resiliência/backoff (`RNF03`), enquanto os testes usam um adaptador fake/stub determinístico carregado com fixtures reais de publicações do TJDFT.

---

## 2. Estratégia de Testes ao Aprofundar: Substitua, Não Empilhe (*Replace, Don't Layer*)

- Testes unitários antigos acoplados a módulos rasos internos tornam-se obsoletos assim que a nova interface profunda está coberta por testes na **Costura (`Seam`)**; remova os testes acoplados à implementação antiga.
- Os novos testes devem validar resultados observáveis através da interface pública e sobreviver a refatorações internas.

---

## 3. Padrão "Design It Twice" (John Ousterhout)

Sua primeira ideia de interface raramente é a melhor. Quando estiver desenhando um módulo central do Orion Jurídico (ex.: motor de prazos CPC, esteira de triagem, integrador PJe/TJDFT ou parser cognitivo de decisões):

1. **Enquadre o espaço do problema:** Liste as restrições, os termos do `GLOSSARY.md` envolvidos e a categoria de dependência (1 a 4 acima).
2. **Gere 2 a 3 designs radicalmente diferentes** (usando subagentes paralelos com janela de contexto limpa quando disponível, ou seções comparativas):
   - **Design A (Interface Mínima):** Máxima alavancagem com 1 a 3 pontos de entrada.
   - **Design B (Orientado ao Caso Comum):** Torna o caso de uso de 90% dos advogados trivial e sem configuração.
   - **Design C (Foco em Portas & Adaptadores):** Isola políticas de retentativa, cache e auditoria atrás da costura.
3. **Compare e Recomende:** Avalie cada opção sob os critérios de **Profundidade (`Depth`)**, **Localidade (`Locality`)** e **Posicionamento da Costura (`Seam Placement`)**, e apresente uma recomendação clara e opinativa ao desenvolvedor.

