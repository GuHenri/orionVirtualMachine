# DASHBOARD — Insights do Orion Jurídico

**Painel:** [Looker Studio](https://datastudio.google.com/reporting/b95867f6-7946-4d94-a45d-6ae01f7d96d4) ·
**Base:** [planilha Google](https://docs.google.com/spreadsheets/d/1taF4fL8zye0RmRgrZfaPDrnkQmtgXAE0kn5QhcH4riE/edit)
(cópia versionada em [`dashboard/dados/`](dashboard/dados/))

Desde 03/12/2026 os gráficos usam **dados reais**. A versão anterior, com 240 registros sintéticos, saiu do painel.

## Página 1 — Publicações do TJDFT no DJEN

![Página de publicações do TJDFT](prints/dashboard-publicacoes.png)

| Item | Valor |
| --- | --- |
| Fonte | API pública do DJEN (CNJ), `comunicaapi.pje.jus.br`, sem chave |
| Período | 14 dias úteis, de 13/11/2026 a 02/12/2026 |
| Publicações na amostra | 10.573 |
| Órgãos julgadores · classes · circunscrições | 234 · 150 · 18 |
| Filtros | circunscrição, tipo de documento e período; clicar em um gráfico filtra os demais |

### Leitura dos dados

- **Decisões (37,9%) e certidões (25,4%)** são a maior parte do que chega; sentenças (9,1%) e despachos (9,0%) vêm depois.
- **Concentração:** 2ª instância e outros (29,5%) e Brasília (25,5%) somam mais da metade; depois Taguatinga (9,6%) e
  Ceilândia (7,5%).
- **Classes mais frequentes:** Procedimento Comum Cível (16,7%), Cumprimento de Sentença (14,4%) e Execução de Título
  Extrajudicial (11,9%).
- **Intimações** são 92,8% das comunicações; editais, 7,0%.

**Consequência para o produto:** quase tudo é intimação ligada a decisão, certidão, sentença ou despacho, o que
sustenta priorizar a triagem e o cálculo de prazo no Mission Control.

### Método e limites

- Amostragem sistemática: páginas de 100 itens espalhadas entre a 1ª e a 100ª de cada dia, para não pegar só o primeiro
  lote publicado.
- Os números mostram a **composição de uma amostra**, não o volume total do tribunal nem a evolução diária (a amostra
  tem teto por dia).
- A circunscrição é inferida do nome do órgão julgador; o que não identifica região entra em "2ª instância e outros".
- Tipos de documento que a API devolve só como código numérico aparecem como "Não classificado".

### LGPD

A coleta grava apenas **contagens** por data, circunscrição, órgão julgador, tipo de comunicação, tipo de documento,
classe e meio. Não grava número de processo, nome de parte ou advogado, nem teor de publicação.

## Página 2 — Engenharia do produto

![Página de entregas da equipe](prints/dashboard-engenharia.png)

Atividade real do repositório entre 04/08 e 02/12/2026: commits da `main`, pull requests mesclados (pelo autor) e issues
concluídas (pelo responsável ou, na falta dele, por quem abriu).

| Integrante | Commits | Pull requests mesclados | Issues concluídas |
| --- | ---: | ---: | ---: |
| Gustavo Henrique Silva Fernandes | 64 | 4 | 23 |
| Ígor Tavares Rocha | 35 | 15 | 10 |
| João Gabriel Assunção de Labio | 17 | 7 | 10 |
| Professor e automações | 2 | 0 | 0 |

Contagem de commits ou issues não mede esforço nem complexidade; serve para mostrar a rastreabilidade do trabalho.

## Como atualizar

A coleta do DJEN precisa rodar **a partir do Brasil** (um acesso feito de servidor nos EUA recebeu HTTP 403), por isso
não é automática no GitHub Actions nem no Render.

```bash
git fetch origin
node scripts/dashboard/coleta-djen.mjs 14 8 Docs/dashboard/dados/tjdft-publicacoes.csv
node scripts/dashboard/coleta-projeto.mjs Docs/dashboard/dados/projeto-atividade.csv   # exige o GitHub CLI autenticado
```

Depois, na planilha, importe cada CSV na aba correspondente (`publicacoes` e `projeto`) substituindo o conteúdo, e no
Looker Studio use **Atualizar dados**. Ajuste as datas escritas nos subtítulos do painel.
