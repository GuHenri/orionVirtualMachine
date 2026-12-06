# Formato de `scripts/data-model/model.mjs`

Tudo o que o `schema.sql` não diz fica aqui. `build-docs.mjs` valida cada item.

## `domains[]`

```js
{
  id: "prazos",                       // vira dominios/<id>.html
  name: "Prazos Processuais",
  summary: "Uma ou duas frases em linguagem de negócio.",
  tables: ["process_deadlines", ...],   // cada tabela do schema em exatamente um domínio
  focal: "process_deadlines",           // entidade em destaque (1 por diagrama)
  width: 1000, height: 730,             // viewBox do diagrama
  entities: {                           // layout: x, y, w (grade de 4px); anchor = caixa de outro domínio
    process_deadlines: { x: 380, y: 60, w: 260 },
    users: { x: 380, y: 460, w: 260, anchor: true },
  },
  edges: [                              // linhas desenhadas (subconjunto das relationships)
    { from: ["process_deadlines", "left", 100], to: ["process_deadline_revisions", "right", 100],
      card: ["1", "N"], label: "REVISADO EM", inferred: false, via: 352, self: 360 },
  ],
  relationships: [                      // lista COMPLETA, vira a tabela da página
    fk("process_deadlines(decided_by, tenant_id)->users", "N : 1", "significado"),
    inferred("origem", "destino", "N : 0..1", "significado", "arquivo.ts", "trecho literal"),
  ],
  notes: ["Observações sem relação de tabela (ex.: referência a recurso externo)."],
}
```

- Porta de aresta: `[entidade, lado, coordenada]`, lado `left|right|top|bottom`; a coordenada é y para left/right e x para top/bottom e precisa cair dentro da caixa.
- Altura de entidade = `44 + 18 × campos + 12`; âncora = 48. Use isso para evitar que linhas cruzem caixas.
- No máximo 9 caixas e 12 linhas por diagrama (orçamento da `diagram-design`); FKs que cruzariam o desenho ficam só na tabela.

## Layout padrão do diagrama de domínio

- Âncoras (tabelas de outro domínio) **sempre** na faixa do topo: `y: 44`, acima da tabela do domínio que mais aponta para elas.
- Tabelas do domínio nas colunas `x: 40 / 380 / 720`, primeira linha em `y: 160`.
- Ligações com âncoras saem da borda de cima (`top` → `bottom` da âncora); para desviar, use `via` entre 120 e 136 (corredor entre a faixa e as tabelas).

## `lifecycles{}` (ciclo de vida, uma entrada por domínio)

```js
prazos: {
  title, subject: "tabela.coluna", checkColumn: "tabela.coluna",   // checkColumn: o build exige que TODOS os valores do CHECK apareçam
  intro: "frase", steps: ["passo 1", "…"],
  diagram: { cols, colPitch, rowPitch, x0, y0, bottom?, groups?: [{ id, col, rows: [r0, r1], title }],
    nodes: [{ id, col, row, kind: "step|state|review|final|unused|other|store", title, value?|sub?, step?, focal? }],
    edges: [{ from, to, fs, ts, fo?, tO?, via?, label?, code? }] },   // code: true = só o TypeScript decide (tracejado laranja)
  evidence: [[arquivo, "trecho literal"]],
}
```

- Estado permitido no schema que nenhum código usa entra como `kind: "unused"`, sem arestas (ex.: `collection_runs.CANCELLED`).
- Transição contínua só quando um gatilho ou uma função `app_private` a faz ou a garante.

## `visibility{}` (quem vê cada coluna do diagrama)

`{ tabela: { user: [...], masked: [...], reviewer: [...], never: [...], evidence: [[arquivo, trecho]] } }`, rastreado nas respostas da API (`toView`, `SELECT` que volta para a tela). Para usar `never`, todas as leituras da tabela na API precisam ter sido conferidas. Na dúvida, deixe a coluna sem marca (não rastreada).

## `entities{}`

`{ name, tag, meaning, fields: [[coluna, tipo, marca]] }`, com marca `pk`, `fk`, `ref` (referência sem FK) ou `""`. Liste só atributos relevantes; o Liam ERD mostra todos.

## `sources[]` (origem dos dados)

```js
{
  id: "djen", name: "DJEN", full: "nome completo", host: "comunicaapi.pje.jus.br",
  status: "PRODUÇÃO",                   // PRODUÇÃO | LABORATÓRIO | NÃO IMPLEMENTADA | SAÍDA
  client: "apps/api/src/modules/legal-integrations/djen.client.ts",
  evidence: { file, pattern }, summary: "…",
  record: "Comunicação", recordPath: "items[]",   // cabeçalho da "tabela da API" no diagrama
  fields: [                             // linhas da tabela da API, na ordem em que aparecem no desenho
    { id: "texto", label: "texto", type: "teor", evidence: "texto: str(r.texto)" },  // evidence = trecho no client
  ],
}
```

Só fontes com `fields` ganham diagrama de mapeamento. Agrupe campos que sempre andam juntos numa linha (`"classe · assuntos[]"`) para a tabela caber em ~14 linhas.

## `flows[]`

```js
{
  id: "coleta", name: "Coleta Processual", sources: ["djen", "datajud"],
  trigger: "Quem/o que dispara", runsIn: "worker | api",
  tables: ["tracked_processes", ...],   // tabelas que o fluxo grava
  steps: ["Frase do passo para quem é de fora do time", "…"],   // lista numerada ao lado do pipeline
  diagram: { cols, rowPitch?, nodes: [{ id, col, row, kind: "source|step|store|discard", title, sub, step, focal }], edges: [{ from, to, label, dashed }] },
  mappings: [ map(source, [fieldIds], step, "CHIP ≤14", "transformação", "tabela.coluna", file, pattern) ],
  discarded: [ drop(source, [fieldIds], "rótulo", "por quê", file, pattern) ],
}
```

- **Um `map` por coluna de destino** em cada fluxo e fonte; vários campos que formam a coluna vão juntos em `fields` (o desenho usa um barramento). O build recusa duplicatas.
- A frase do passo diz **por qual dado** a API é consultada e **o que volta** (ex.: "O escritório informa o número da OAB e a UF, e o worker consulta o DJEN por essa OAB"). Nunca deixe isso implícito.
- Pipeline em **no máximo 3 colunas**, para o diagrama equilibrar com a lista de passos ao lado. Para caber, desça nós para a linha de baixo; uma aresta na mesma linha pode ir da direita para a esquerda (ex.: `DataJud → Busca`). Fluxos com 3 ou mais linhas e poucos passos usam `rowPitch` menor (padrão 216; o Laboratório usa 132).
- `step` é o número do passo em `steps` onde o dado chega à coluna; aparece no selo da linha junto com o `chip` (transformação curta: `SHA-256`, `HMAC`, `CÓPIA`, `CONTAGEM`, `REDIGE SIGILO`…).
- `discarded[].fields` marca as linhas da tabela da API como **lido, não gravado** (riscadas); campos que o fluxo nem lê ficam **não usado** (apagados). Use `[]` para descartes que não correspondem a uma linha (ex.: resposta bruta).
- `mappings[].to` precisa existir no schema. Fluxos que não gravam nada (laboratório) têm `tables: []`, `mappings: []` e explicam isso em `discarded`.
