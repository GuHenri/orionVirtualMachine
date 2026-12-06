# Regras jurídicas do módulo de prazos processuais

**Status: implementação técnica; NÃO validada juridicamente.** Cada regra abaixo traz norma, artigo, URL, versão e data de consulta. Consulta feita em **2026-11-17** por leitura de páginas públicas (sem scraping automatizado em massa e sem credenciais). Nenhum blog foi usado como fonte normativa. O que não pôde ser lido está listado na seção 4 e **bloqueia ou rebaixa** o cálculo afetado.

## 1. Regras implementadas (escopo v1: prazo processual cível, TJDFT, em dias, comunicação por Diário Eletrônico/DJEN)

| Regra | Fonte | Versão consultada | Efeito no motor |
|---|---|---|---|
| Publicação = 1º dia útil seguinte ao da disponibilização (D0 → D1) | CPC art. 224 §2º; Lei 11.419/2006 art. 4º §3º; Res. CNJ 455/2022 art. 11 §2º–§3º | CPC: texto compilado no Planalto, sem notas de alteração nos arts. 219/220/224; Lei 11.419: texto original; Res. 455: texto original (DJe 02/05/2022) | `publicationDate` |
| Contagem começa no 1º dia útil seguinte à publicação (D1 → D2) | CPC art. 224 §3º; Lei 11.419 art. 4º §4º; CPC art. 231 VII | idem | `deadlineStartDate` (D2) = dia 1 da contagem |
| Exclui o dia do começo e inclui o do vencimento | CPC art. 224 caput | idem | D1 não conta; vencimento conta |
| Dias úteis nos prazos processuais em dias | CPC art. 219 caput e parágrafo único | idem | só dias com expediente e sem suspensão contam |
| Suspensão de 20/12 a 20/01, inclusive | CPC art. 220 caput | idem | dias da janela não são contados; início que cai na janela começa a contar no 1º dia contável após 20/01 |
| Vencimento em dia sem expediente é protraído ao 1º dia útil seguinte | CPC art. 224 §1º; Portaria Conjunta TJDFT 105/2025 art. 5º (feriado) | idem | usado nos dias corridos; nos dias úteis a contagem já salta dias sem expediente |
| Feriado: suspensão do expediente; prazos que se iniciem ou completem em feriado são prorrogados ao 1º dia útil | Portaria Conjunta TJDFT 105/2025 arts. 4º e 5º (Res. CNJ 71/2009 citada no art. 4º) | Portaria de 17/12/2025, disponibilizada 26/12/2025, publicada 29/12/2025 | eventos `FERIADO_*` com efeito verificado |
| Dias corridos só com norma específica | CPC art. 219 (regra geral é dia útil) | idem | `DIAS_CORRIDOS` exige `legalBasis` e sai como `REQUIRES_REVIEW` |
| Indisponibilidade do sistema prorroga o vencimento (limiares: >60 min entre 6h e 23h; qualquer entre 23h e 24h) | Res. CNJ 455/2022 arts. 6º–8º; CPC art. 224 §1º | texto original | **registrável como evento `INDISPONIBILIDADE`, nunca inferido**; sem registro o motor não a considera |
| Intimação/citação pelo Domicílio Judicial Eletrônico: início na consulta (dia útil seguinte se em dia não útil) ou 10 dias corridos sem consulta | Res. CNJ 455 art. 20 e §§; Lei 11.419 art. 5º; CPC art. 231 V | texto original | **`UNSUPPORTED_RULE`** nesta versão |
| Intimação pessoal (Fazenda, Defensoria, MP) e prazo em dobro | CPC arts. 183, 186, 229 (§2º: não vale em autos eletrônicos) | idem | **`UNSUPPORTED_RULE`** |
| Prazo supletivo de 5 dias quando lei/juiz não fixam | CPC art. 218 §3º | idem | não aplicado automaticamente; vira candidato `POTENTIAL` para revisão |

URLs: CPC https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2015/lei/l13105.htm (e `l13105compilada.htm`); Lei 11.419/2006 https://www.planalto.gov.br/ccivil_03/_ato2004-2006/2006/lei/l11419.htm; Res. CNJ 455/2022 (cópia do clipping do STJ: https://stj.jus.br/internet_docs/biblioteca/clippinglegislacao/Res_455_2022_CNJ.pdf); Portaria Conjunta TJDFT 105/2025 https://sei.tjdft.jus.br/sei/publicacoes/controlador_publicacoes.php?acao=publicacao_visualizar&id_orgao_publicacao=0&id_documento=5146952; calendário https://www.tjdft.jus.br/feriados-e-expedientes-suspensos; notícia https://www.tjdft.jus.br/institucional/imprensa/noticias/2025/dezembro/tjdft-divulga-calendario-de-feriados-de-2026.

## 2. Alterações legislativas recentes verificadas (até 2026-11-17)

- **Lei 15.479/2026** (DOU 30/07/2026): altera CPC arts. 196 (p.ú.), 529-A (novo), 913 (p.ú.); **não altera** arts. 183, 186, 219, 220, 224, 229, 231; vigência 1 ano após a publicação (ainda não vigente). Sem regra transitória para prazos.
- **Lei 15.484/2026** (DOU 04/08/2026, ed. extra): regime de relevância do recurso especial; altera arts. 927, 932, 979, 988, 998, 1.030, 1.039, 1.042 e acrescenta 1.035-A; **não altera** a contagem de prazos; vigência 30 dias após a publicação.
- Res. CNJ 455/2022 foi alterada pelas Res. CNJ 569/2024 e 624/2025 (informação de buscador, **texto consolidado não lido**; ver seção 4).

## 3. Calendário TJDFT 2026 — como cada evento é tratado

Fonte única dos eventos: tabela oficial do TJDFT (página "Feriados e expedientes suspensos") conferida com a Portaria Conjunta 105/2025 e a notícia oficial de 29/12/2025. Cada evento guarda a base **exatamente como impressa pela fonte**. Efeito sobre prazos só é marcado como verificado quando a fonte o afirma:

- **Verificado (dia sem expediente; prazos prorrogados):** feriados legais da tabela, feriados forenses (16–18/02, 11/08, 01–02/11, 08/12), Semana Santa (01–05/04), recesso (02–06/01, 20–23/12, 26–30/12) e 30/10 (a notícia oficial diz "será feriado", transferência do ponto facultativo de 28/10).
- **`UNVERIFIED` (efeito sobre prazo não declarado):** pontos facultativos 20/04, 04/06 (Portaria art. 2º VII: "ponto facultativo (Corpus Christi)"; a tabela rotula apenas "Corpus Christi"), 05/06, 29/06 (Port. Conj. 48/2026, texto não lido), 10/08 e 07/12; e 24/12 e 31/12 ("véspera", sem rótulo nem base). A Portaria diz que feriado suspende expediente e prorroga prazos (arts. 4º e 5º) mas **não** diz isso do ponto facultativo.
- **Período do art. 220 do CPC** é regra, não lista: 20/12–20/01, inclusive.
- Fora de 2026 **não há calendário**: o motor retorna `CALENDAR_GAP`.

O motor calcula dois cenários extremos para as datas `UNVERIFIED` (todas úteis × todas não úteis). Se os vencimentos coincidem, a data não depende da dúvida; se divergem, o resultado é `REQUIRES_REVIEW` com as duas datas.

## 4. Lacunas e pendências de verificação (NÃO resolvidas)

1. Texto **consolidado** da Res. CNJ 455/2022 com as Res. 569/2024 e 624/2025: `atos.cnj.jus.br` e `cnj.jus.br` retornam HTTP 403 a clientes automatizados. Foi lida a cópia do clipping do STJ, que é o texto **original**; a numeração dos artigos sobre Domicílio Judicial Eletrônico mudou nas alterações (busca indica art. 18 reescrito), portanto **não se cita número de artigo da Res. 455 para o Domicílio**. A regra do DJEN (art. 11 §2º–§3º) coincide com o CPC e a Lei 11.419, que são as fontes primárias usadas.
2. Efeito dos pontos facultativos sobre prazos (ver seção 3) e Portaria Conjunta 48/2026 (não localizada).
3. Divergências no próprio TJDFT: "Lei 11967" vs "11697" nas linhas de jan/fev; 04/06 e 30/10 rotulados de modo diferente entre tabela, Portaria e notícia.
4. Data do cabeçalho da Portaria (17/12/2025) difere das assinaturas (19/12/2025); registrado, sem efeito no cálculo.
5. O Planalto avisa que o texto das leis "não substitui o publicado no DOU".
6. Prazos para outros anos, outros tribunais e demais regimes (penal, trabalhista, Juizados, Fazenda, Defensoria, litisconsortes) **não estão no escopo**.

**Qualquer vencimento produzido pelo módulo é SUGESTÃO sujeita a confirmação do advogado. O módulo não está liberado para produção sem revisão jurídica.**

## 5. Estado da implementação (2026-11-17)

- **Implementado e testado localmente:** calendário TJDFT 2026 com fontes; motor (dias úteis, dias corridos com norma específica, art. 220, protração, dois cenários para datas `UNVERIFIED`); extrator de candidatos; revisão humana; alertas; persistência com RLS, trilha append-only e travas; API `/v1/prazos/*` desligada por padrão. Os 12 exemplos de `prazos-exemplos-conferidos.md` são comparados com o motor; 8 mutantes manuais do motor/calendário/revisão foram mortos pelos testes.
- **Depende de revisão jurídica:** seções 3 e 4 acima e as quatro ressalvas do final de `prazos-exemplos-conferidos.md`.
- **Ações de revisão desligadas por padrão (D-016):** `PRAZOS_ENABLED` libera só leitura e simulação; confirmar, corrigir, descartar e registrar manualmente exigem também `PRAZOS_REVIEW_ENABLED`, que só deve ser ligado após decisão sobre autorização por processo.
- **Autorização por processo:** o modelo atual (`tenant` + capability) não tem vínculo usuário–processo. `deadline:confirm` dá acesso a todos os prazos **do próprio escritório**; a única restrição por processo implementada é a falha fechada para processo sigiloso rastreado (`tracked_processes.sigilo_level` ≠ 0). Não foi criado mecanismo novo de vínculo para não contrariar o modelo existente; fica como pendência de arquitetura.
- **LGPD:** nenhuma coluna guarda o teor; guardam-se hash do teor normalizado, número CNJ, datas, regra, motivos e justificativas do advogado (texto livre, até 2.000 caracteres, sob RLS; **sem política de retenção aprovada** e sem rotina de exclusão; não há DELETE concedido). Exige decisão do encarregado antes de habilitar.
- **Fora do escopo desta versão:** intimação pessoal, citação, Domicílio Judicial, prazo em dobro, litisconsortes, horas/meses, indisponibilidade inferida, outros tribunais/regimes/anos, ligação automática com o DJEN, IA, notificações.

## 6. Evolução: destinatário, avisos recursais e expectativas (2026-11-18)

- **Fontes confirmadas (consulta 18/11/2026):** CPC, texto consolidado da Câmara dos Deputados (https://www2.camara.leg.br/legin/fed/lei/2015/lei-13105-16-marco-2015-780273-normaatualizada-pl.html): arts. 1.003 (caput, §1º e §§5º-6º), 1.009, 1.010 §1º, 1.015, 1.021, 1.023, 1.026 e 1.070. Planalto (compilado): arts. 180, 183, 186, 218, 219, 220, 224, 229, 231 e 272. A redação original (DOU 17/03/2015) não foi comparada.
- **Não verificado:** texto compilado da Res. CNJ 455/2022 (HTTP 403 em atos.cnj.jus.br, inclusive o PDF compilado indicado); arts. 523 e 525 (só resumo); arts. 1.029 a 1.042 (a Lei 15.484/2026 alterou os arts. 1.030 e 1.042); normas do TJDFT sobre DJEN/Domicílio. Indícios em fontes secundárias (consultas do CNJ sobre o DJEN como marco; esclarecimento de fevereiro de 2026 sobre o dia do envio ao Domicílio) servem só de roteiro para a revisão jurídica.
- **Implementado:** classificador de destinatário, identidade por HMAC, vínculos de polo (HUMAN), catálogo de regras com avisos informativos e modelo de expectativas. Nada disso produz vencimento definitivo; `SUGGESTED` exige destinatário com evidências consistentes.
- **Bloqueado (não improvisar):** regras do Domicílio, intimação pessoal e prazo em dobro; cumprimento de sentença (523/525); recurso especial/extraordinário; confirmação de evento condicionante; retenção e eliminação de vínculos (LGPD); autorização por processo.

### 6.1 Verificação final da primeira etapa

- **Destinatário x prazo:** `recipient CONFIRMED` significa só "evidências consistentes de destinatário". Não muda o prazo para `CONFIRMED`, não comprova habilitação e não substitui a decisão do advogado.
- **Sigilo não verificado (caso D):** permanece `PENDING_REVIEW`; recálculo não promove; confirmar o cálculo do sistema é negado até o sigilo ser verificado.
- **Eventos condicionados (caso G):** "cálculo apresentado" é a condição; "intimação posterior realizada" é o marco. Comprovar a condição não inicia a contagem. Confirmação do marco e geração de vencimento seguem bloqueadas (sem autorização por processo e com a revisão desligada).
- **Bloqueio de LGPD:** vínculos e identidades não têm retenção nem eliminação definidas; `PRAZOS_LINKS_ENABLED` deve ficar desligada fora de ambiente descartável.
- **Migrations em pipeline automático:** aditiva, atômica, idempotente e sem concessão de capability; exige privilégios de dono (como as anteriores) e um breve bloqueio de `process_deadlines` no ALTER TABLE.
- **Polo declarado depois da ingestão (D-027):** a classe do destinatário fica defasada até uma RECLASSIFICAÇÃO EXPLÍCITA (`POST /v1/prazos/vinculos/representacoes/:id/reclassificar`). Ela só reavalia a classe, nunca promove o prazo (um `PENDING_REVIEW` continua pendente, mesmo com destinatário CONFIRMED), só rebaixa `SUGGESTED` quando a evidência deixa de ser consistente e nunca altera prazo decidido por pessoa. Não há gestão de vínculos nem botão de reclassificar na tela (lacuna): hoje só pela API.
