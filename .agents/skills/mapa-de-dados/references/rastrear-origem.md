# Rastrear a origem de um dado (API externa → coluna)

Método para preencher `sources` em `scripts/data-model/model.mjs`. Trabalhe só com o código-fonte.

## 1. Mapear as fontes

```bash
grep -rnE "https?://" apps/*/src --include=*.ts | grep -v test     # hosts externos
grep -rn "new <Cliente>\|<Cliente>," apps/*/src --include=*.ts     # quem instancia/injeta cada cliente
```

Classifique cada fonte:

| Status | Critério |
|---|---|
| `PRODUÇÃO` | Algum fluxo grava dados derivados dela no banco. |
| `LABORATÓRIO` | Só é chamada por endpoints de consulta/diagnóstico que devolvem a resposta sem persistir (confirme: nenhum `INSERT`/`UPDATE`/função `app_private.*` no caminho). |
| `NÃO IMPLEMENTADA` | Aparece em enum, CHECK ou comentário, mas não há cliente. Documente como lacuna, sem inventar fluxo. |
| Saída | O sistema só envia dados (ex.: e-mail). Registre à parte; não entra nos mapeamentos de entrada. |

## 2. Seguir um fluxo até a coluna

Para cada chamador do cliente, percorra as camadas e anote o arquivo de cada salto:

1. **Normalização na borda** (`normalize*`, schemas `zod`): nome do campo bruto da API → nome interno. Ex.: `numero_processo` → `numeroProcesso`.
2. **Filtro e minimização**: o que é descartado antes de qualquer persistência (comentários "Minimização (LGPD)" costumam marcar isso).
3. **Caso de uso / porta**: o objeto que chega ao repositório (`IngestInput`, `DiscoveredProcess`, `SnapshotCandidate`…).
4. **Persistência**: o `INSERT`/`UPDATE` ou a função `SECURITY DEFINER` em `apps/api/src/database/*-migration.ts` que grava a coluna. Funções recebem JSON: siga a chave (`p_candidate->>'sigiloLevel'`) até a coluna.

## 3. Registrar cada campo

- **Gravado** → `mappings`: `{ api, transform, to: "tabela.coluna", evidence }`. `api` é o nome bruto na fonte (`items[].numero_processo`, `_source.nivelSigilo`). `transform` descreve em português a transformação: cópia, normalização de formato, hash, cifra, HMAC, agregação (máximo, contagem), redação por sigilo, uso só para derivar outra coluna.
- **Usado só em memória** → `discarded` com o motivo (ex.: "comparado por HMAC com advogados monitorados; nome e OAB nunca persistidos").
- **Ignorado** → `discarded` só se for relevante para LGPD/sigilo (nomes de partes, teor, JSON bruto, URLs assinadas).
- Escolha `evidence.pattern` como um trecho curto e estável da linha que faz a transformação (o build exige que ele exista no arquivo).

## 4. Armadilhas comuns

- Um mesmo campo pode ter destinos diferentes por fluxo (ex.: `numero_processo` vai para `tracked_processes` na coleta e para `process_deadlines` na busca de prazos): registre um mapeamento por fluxo.
- JSONB guarda estruturas inteiras (`tracked_processes.snapshot`): descreva o que entra e o que é removido antes (redação por sigilo), sem listar valores.
- Colunas derivadas pelo domínio (ex.: `rule_id`, `candidate_status` calculados a partir do teor) são mapeamentos com `transform` "derivado por <função>", não cópias.
- Número de processo exibido mascarado na API não muda o que é gravado: documente a coluna como está no banco.
