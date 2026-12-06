# Regras de tratamento dos dados externos

Complementa a página [Origem dos dados](origem-dos-dados.html). Aquela página mostra **de onde** vem cada campo e **onde** ele é gravado. Este documento explica **as decisões** que o sistema toma no caminho: o que é confiável, o que é descartado e o que nunca sobrescreve o quê.

Os números dos passos (①, ②…) são os mesmos dos fluxos numerados da página Origem dos dados.

> **Todos os exemplos são fictícios.** Números de processo, nomes e OAB foram inventados ou tirados dos testes automatizados. Nenhum dado real foi consultado.

| Fluxo | Onde as regras ficam no código | Testes que garantem as regras |
|---|---|---|
| Coleta Processual | `apps/api/src/modules/legal-integrations/collection/collection-policy.ts`, `discovery.djen.ts` | `collection-policy.test.ts`, `apps/api/test/collection-*.test.ts` |
| Busca automática de prazos | `apps/api/src/modules/deadlines-automation/automation.runner.ts`, `apps/api/src/modules/deadlines/deadlines.service.ts`, `packages/domain/src/prazos/candidates.ts` | `apps/api/test/prazos-automacao.test.ts`, `prazos-api.test.ts`, `prazos-vinculos.test.ts` |
| Nome de referência da OAB | `apps/api/src/modules/platform/auth/oab-registry.ts` | testes de auth |

---

## 1. Coleta Processual (DJEN → DataJud → Processo Acompanhado)

### ② Descoberta: do DJEN só saem o número do processo e a data

O worker lista no DJEN as publicações da OAB do escritório. De cada publicação, o sistema guarda **apenas** o número do processo e a data de disponibilização. Partes, advogados, teor e a resposta bruta são descartados ali mesmo, antes de qualquer gravação. É a minimização exigida pela LGPD.

Regras do número do processo (`normalizeCnjNumber`):
- O sistema tira pontos, traços e espaços.
- Precisam sobrar **20 dígitos**.
- O processo precisa ser do **TJDFT**, ou seja, os dígitos 14 a 16 devem ser `807` (segmento 8.07).
- Uma publicação sem número conta como "descartada". Um número fora da regra fica marcado como inválido e **não** é consultado no DataJud.

**Exemplo:**

| Publicação no DJEN | Resultado |
|---|---|
| `0000000-02.2026.8.07.0001`, disponibilizada em `15/10/2026` | entra como `00000000020268070001`, data `2026-10-15` |
| `0000000-02.2026.8.26.0001` (TJSP) | inválido: não é do TJDFT, não vai para o DataJud |
| número em branco | descartada (conta no total de descartes) |

Se o mesmo processo aparece em várias publicações, `last_publication_at` guarda a **mais recente**, nunca recua.

### ⑤ Classificação da resposta do DataJud

O DataJud é um índice de busca dividido em partes internas (*shards*). Às vezes uma dessas partes não responde, e a resposta chega pela metade. A regra central é: **resposta incompleta nunca é tratada como "o processo não existe".**

As verificações são feitas nesta ordem (`classifyDatajudResult`):

| # | Situação | Classificação | Tenta de novo? | Guarda algo? |
|---|---|---|---|---|
| 1 | Credencial recusada (401/403) | `FAILED_PERMANENT` | não, e **interrompe a coleta inteira** | não |
| 2 | Requisição inválida ou JSON ilegível | `FAILED_PERMANENT` | não | não |
| 3 | Timeout, 429, 5xx, falha de rede | `INCOMPLETE` | sim | não |
| 4 | Alguma parte interna falhou | `INCOMPLETE` (`PARTIAL_SHARDS`) | sim | o que veio, como **parcial** |
| 5 | `total` maior que os registros recebidos | `INCOMPLETE` (`TRUNCATED_HITS`) | não | o que veio, como **parcial** |
| 6 | Completa e vazia | `CONCLUSIVE_NOT_FOUND` | não | a ausência confirmada |
| 7 | Completa, com registros | `CONCLUSIVE_DATA` | não | o resultado definitivo |
| 8 | Completa, mas **todos** os registros são sigilosos | `SKIPPED_SIGILO` | não | só os metadados públicos |

As novas tentativas usam espera crescente com variação aleatória. São no máximo 4 tentativas, com espera inicial de 2 min e teto de 1 h (`nextRetry`).

**Exemplo:** a consulta do processo `00000000020268070001` volta com 1 registro, mas uma das 3 partes internas do índice falhou. O resultado é `INCOMPLETE` com um candidato **parcial**. O sistema guarda o que chegou, marcado como parcial, e agenda nova tentativa. Se não houvesse nenhum registro, **nada** seria guardado: o resultado não vira "não encontrado".

### ⑤ Sigilo: os detalhes são apagados antes de gravar (RF09)

- Um registro é sigiloso quando `nivelSigilo` é **diferente de 0**.
- Isso inclui o campo **ausente**: sem a informação, o sistema não presume que o processo é público (falha fechada).
- De um registro sigiloso ficam **só a identificação e as datas**: número, tribunal, grau, nível de sigilo, data da última atualização e data de ingestão.
- São apagados classe, assuntos, órgão julgador, data de ajuizamento, sistema, formato e **todas as movimentações**.

**Exemplo:** o DataJud devolve dois registros do mesmo processo, um por instância:

```json
[
  { "grau": "G1", "nivelSigilo": 0, "classe": {"nome": "Classe"}, "orgaoJulgador": {"nome": "Vara"},
    "movimentos": [{"nome": "A"}, {"nome": "B"}] },
  { "grau": "G2", "nivelSigilo": 3, "classe": {"nome": "Classe"}, "orgaoJulgador": {"nome": "Vara"},
    "movimentos": [{"nome": "A"}, {"nome": "B"}] }
]
```

O que é gravado no snapshot do Processo Acompanhado:

```json
[
  { "grau": "G1", "classe": "Classe", "orgaoJulgador": "Vara",
    "movimentos": ["A", "B"], "restritoPorSigilo": false },
  { "grau": "G2", "classe": null, "orgaoJulgador": null, "assuntos": [],
    "movimentos": [], "nivelSigilo": 3, "restritoPorSigilo": true }
]
```

| Coluna | Valor | Por quê |
|---|---|---|
| `datajud_quality` | `CONCLUSIVE` | resposta completa |
| `movement_count` | `2` | contado **depois** da redação, então só entram os movimentos do G1 |
| `sigilo_level` | `3` | o maior nível entre os registros; os fluxos de Prazos e Representação leem este valor |
| status do item | `CONCLUSIVE_DATA` | um registro continua público; se os dois fossem sigilosos, seria `SKIPPED_SIGILO` |

### ⑥ Gravação: o resultado guardado nunca piora

A cada nova consulta, o sistema compara o resultado novo com o que já está guardado (`decideSnapshot`). As decisões possíveis são **REPLACE** (substituir), **KEEP** (manter o guardado) e **TOUCH** (manter e só registrar que a fonte foi consultada de novo).

| Já guardado | Chega agora | Decisão | Observação |
|---|---|---|---|
| conclusivo | falha ou parcial | KEEP | parcial não substitui conclusivo |
| conclusivo ou parcial | resposta vazia conclusiva | KEEP | registra a anomalia `CONCLUSIVE_EMPTY_OVER_DATA` |
| nada | resposta vazia conclusiva | REPLACE | ausência confirmada |
| ausência confirmada | resposta vazia de novo | TOUCH | só renova a data |
| parcial com 2 movimentos | parcial com 3 | REPLACE | parcial só substitui parcial se trouxer **mais** movimentos |
| parcial com 3 movimentos | parcial com 3 | KEEP | |
| parcial, nada ou ausência | conclusivo | REPLACE | |
| conclusivo atualizado em 01/10 | conclusivo atualizado em 01/10 | TOUCH | sem alteração na fonte |
| conclusivo atualizado em 01/09 | conclusivo atualizado em 01/10 | REPLACE | fonte mais nova |
| conclusivo atualizado em 01/11 | conclusivo atualizado em 01/10 | KEEP | registra a anomalia `OLDER_SOURCE` |

**Exemplo:** na segunda-feira, o processo é coletado de forma conclusiva, com 12 movimentos. Na terça-feira, o DataJud responde vazio por uma instabilidade. O snapshot de segunda **continua** e a anomalia fica registrada para investigação. O processo não "some" do escritório.

### Resumo da coleta

A soma dos estados dos itens sempre fecha com o total, então nenhum processo some em silêncio (`summarizeRun`):

| Situação | Status da coleta |
|---|---|
| ainda há item pendente, em execução ou com nova tentativa agendada | `RUNNING` |
| terminou, mas algum item ficou `INCOMPLETE` ou `FAILED_PERMANENT` | `COMPLETED_WITH_GAPS` |
| terminou sem lacunas | `COMPLETED` |

Ausência confirmada, sigilo e número inválido **não** contam como lacuna.

**Exemplo:** uma coleta com 40 processos com dados, 20 não encontrados, 10 incompletos sem nova tentativa, 3 falhas permanentes, 3 sigilosos e 2 números inválidos soma 78 itens e termina como `COMPLETED_WITH_GAPS`.

---

## 2. Busca automática de prazos (DJEN → DataJud → Prazo sugerido)

### ① e ② Descoberta e seleção

- O sistema lê o DJEN em **janelas de 7 dias**, da mais recente para trás. A busca precisa ir por janelas porque a primeira página do DJEN não vem ordenada por data.
- Publicações repetidas são contadas uma vez só, pelo `id` da comunicação.
- Ficam de fora as publicações sem `id`, sem número de processo ou sem data de disponibilização.
- Entre os processos encontrados, entram na análise **os N com a publicação mais recente**.
- A OAB pesquisada existe só durante a execução: **nunca** é gravada, registrada em log ou devolvida.

| O que acontece no DJEN | Status da execução |
|---|---|
| falha na primeira janela | `FAILED` (`DJEN_UNAVAILABLE`) |
| falha numa janela posterior | `PARTIAL` (`DJEN_INCOMPLETE`), mantendo o que já foi lido |

### ③ Sigilo: o DataJud é consultado só para isso

Para cada processo selecionado, o sistema pergunta ao DataJud apenas o nível de sigilo:

| Níveis devolvidos | Classificação do sigilo |
|---|---|
| algum nível maior que 0 | `RESTRICTED` (restrito) |
| só nível 0 | `PUBLIC` (público) |
| sem resposta, falha ou nenhum nível informado | `UNKNOWN` (desconhecido, falha fechada) |

As consultas são espaçadas. Depois de **2 respostas 429** (limite de requisições), o sistema para de consultar o DataJud nessa execução: os processos restantes ficam com sigilo desconhecido, e a execução termina como `PARTIAL` (`DATAJUD_RATE_LIMITED`).

### ④ Identificação do prazo no teor

| Sigilo | O que acontece com o teor |
|---|---|
| `RESTRICTED` | **não é analisado**. Gera um item `REQUIRES_REVIEW` com a regra `SIGILO_TEOR_NAO_ANALISADO` e o motivo `SEGREDO_DE_JUSTICA_RF09` |
| `UNKNOWN` | é analisado, mas recebe o motivo de revisão `SIGILO_NAO_VERIFICADO` |
| `PUBLIC` | análise normal |

- **O teor nunca é gravado.** O sistema normaliza o texto e grava só o hash SHA-256 (`text_sha256`), que serve para saber se duas publicações têm o mesmo conteúdo.
- O destinatário é conferido assim: a OAB que aparece na publicação passa por um **HMAC** com a chave do escritório e é comparada com os Advogados Monitorados. Grava-se só o id do Advogado Monitorado que bateu e o polo (ativo ou passivo). Nomes e OAB **não** são gravados.
- Publicação sem teor ou de tipo sem prazo (por exemplo, lista de distribuição) não é gravada (`NOT_PERSISTED`).
- Se o teor indica um prazo condicionado, por exemplo "após o trânsito em julgado", o sistema registra uma **Expectativa de Prazo** **sem data presumida**.

### ⑤ Gravação: sugestão, nunca Prazo Fatal

Um prazo só entra como `SUGGESTED` se as **três** condições abaixo valerem ao mesmo tempo. Em qualquer outro caso, ele entra como `PENDING_REVIEW`:
1. o cálculo determinístico, feito com o Calendário Forense, terminou sem pendência;
2. o sigilo foi verificado;
3. o destinatário foi confirmado.

A chave única é *(publicação, processo, regra)*. Se a mesma publicação chega de novo, nada é duplicado. Um recálculo, por exemplo depois que o calendário é republicado, **nunca promove** um prazo de `PENDING_REVIEW` para `SUGGESTED`.

**Exemplo:**

| Publicação (fictícia) | Sigilo | Destinatário | Resultado |
|---|---|---|---|
| intimação com "prazo de 15 dias", processo público | `PUBLIC` | OAB bate com um Advogado Monitorado | `SUGGESTED`, vencimento calculado a partir da Data de Disponibilização (D0) |
| mesma intimação, mas o DataJud deu 429 | `UNKNOWN` | confirmado | `PENDING_REVIEW` com `SIGILO_NAO_VERIFICADO` |
| intimação num processo com `nivelSigilo` 1 | `RESTRICTED` | — | `REQUIRES_REVIEW` e teor não analisado |
| lista de distribuição | qualquer | — | não gravada |

---

## 3. Nome de referência da OAB no cadastro (DJEN → rascunho → usuário)

Não existe API pública oficial do CNA, então o sistema **não valida** a inscrição na OAB. O que ele faz é sugerir um nome de referência provisório:

1. Consulta no DJEN as publicações dos **últimos 90 dias** daquela OAB e UF, limitado a uma página de 100.
2. Conta quantas vezes cada nome de advogado aparece **com exatamente aquela OAB e UF**.
3. Escolhe o nome **mais frequente** e o marca como `DJEN_REFERENCE`.
4. Quando a pessoa confirma o e-mail, o nome é copiado para o Pedido de Verificação da OAB e vira o nome exibido. Sem nome confiável, o nome exibido é a parte do e-mail antes do `@`.

**Exemplo (fictício):** para OAB `DF 000000`, o DJEN traz 7 publicações: 6 citam "Fulana de Tal" com essa OAB e 1 cita "Fulana Tal" com essa OAB. A sugestão é "Fulana de Tal", com origem `DJEN_REFERENCE`.

| Situação | Resultado |
|---|---|
| nenhuma publicação no período | `NOT_FOUND`: o cadastro segue sem nome (`NONE`), sem inventar |
| DJEN fora do ar | `UNAVAILABLE`: o cadastro segue pendente |
| consulta desligada (modo `off`, o padrão) | sem consulta externa |

---

## 4. Laboratório de integrações

As consultas manuais ao DataJud, ao DJEN ou à Jurisprudência do TJDFT voltam para a tela e **nada é gravado**. O caderno diário do DJEN é baixado e conferido por SHA-256, mas não é interpretado nem guardado, porque contém dados pessoais de terceiros.

---

## Como manter este documento

Ele é escrito à mão, ao contrário das páginas HTML, que o build gera. Quando um dos arquivos da primeira tabela mudar, confira as regras daqui contra o código e os testes indicados. A skill `mapa-de-dados` (Fluxo B) aponta para este arquivo.
