# Ata de Reunião e Documento de Levantamento de Requisitos — Projeto Juriscope

**Data da Reunião:** Outubro de 2026  
**Contexto do Projeto:** Desenvolvimento de MVP de Software Jurídico para Gestão de Publicações, Prazos e Automação de Petições (Projeto de Conclusão de Curso / TCC)  
**Tribunal Alvo (MVP):** Tribunal de Justiça do Distrito Federal e dos Territórios (TJDFT)  

---

## 1. Mapeamento de Participantes e Papéis

| Participante | Papel no Projeto | Representação e Responsabilidade |
| :--- | :--- | :--- |
| **Dr. Fabiano** (*Fabiano de Almeida Nunes*) | **Cliente / Especialista de Domínio de Negócio** | Advogado titular, usuário final do sistema. Responsável por fornecer o entendimento do fluxo de trabalho jurídico, regras do CPC, disponibilizar dados de teste (OAB), validar telas e homologar as soluções propostas. |
| **Nelson / Cristian da Silva** | **Orientador Técnico / Especialista em Arquitetura** | Especialista em Arquitetura de Software e domínio judiciário. Responsável pela orientação técnica, delimitação estratégica do escopo viável para entrega acadêmica (TCC), direcionamento de arquitetura de integração e segurança. |
| **Gustavo** (*Palestrante 3*) | **Líder de Desenvolvimento / Engenharia de Software** | Desenvolvedor da equipe técnica. Responsável pela condução da reunião, condução da elicitação de requisitos, modelagem do sistema e implementação das integrações. |
| **Equipe de Desenvolvimento** (*Palestrantes 4, 5 e 6*) | **Equipe Técnica / Desenvolvedores** | Responsáveis pela análise de segurança, implementação de integrações de API / Web Services do tribunal, rotinas de IA e esteira de automação. |

---

## 2. Problema Central (Dor do Cliente)

O escritório de advocacia enfrenta um gargalo crítico na **gestão diária e pulverizada de publicações judiciais e no controle de prazos processuais fatais**. Atualmente, a rotina depende da consulta manual e fragmentada entre o Diário Administrativo oficial do tribunal, o serviço de Recorte Digital da OAB e o painel do Processo Judicial Eletrônico (PJe).

Os principais pontos de dor identificados são:
1. **Risco de Perda de Prazos Fatais:** A publicação judicial é o ato oficial que deflagra a contagem de prazos processuais. O cálculo manual sob as regras do Código de Processo Civil (diferenciação entre data de disponibilização, data de publicação e primeiro dia útil seguinte, computando apenas dias úteis) é suscetível a falhas humanas de alto impacto.
2. **Falta de Triagem Centralizada:** Ausência de um fluxo de trabalho (*workflow*) interno ágil que permita filtrar o que exige ação imediata versus andamentos meramente protelatórios ou já cumpridos, gerando sobrecarga cognitiva.
3. **Decisões Judiciais Extensas e Não Estruturadas:** As decisões disponibilizadas nos autos ou diários não apresentam os prazos em campos isolados; o contexto completo está diluído no teor textual da decisão, exigindo leitura analítica integral e lenta do advogado para cada despacho.
4. **Armadilha de Ciência Prévia:** A consulta frequente ao PJe sem critério pode disparar a tomada de ciência automática ou acidental, iniciando a contagem do prazo imediatamente antes do previsto pela publicação oficial.

---

## 3. Resumo Executivo

A reunião teve como pauta o alinhamento de escopo, regras de negócio e viabilidade arquitetural para o desenvolvimento do **Juriscope**, software voltado à automação e gestão do fluxo de publicações e prazos processuais para escritórios de advocacia. O objetivo central acordado para o MVP consiste em centralizar a captura de publicações do Diário Administrativo do TJDFT e os andamentos do Processo Judicial Eletrônico (PJe), automatizar o cálculo de prazos com base no Código de Processo Civil (CPC), disparar alertas preventivos contra prazos fatais e utilizar Inteligência Artificial (Claude - Anthropic) para parsing de decisões judiciais e suporte à redação de petições, assegurando uma entrega funcional, segura e estritamente delimitada até dezembro de 2026.

---

## 4. Decisões Tomadas

| Tópico | Decisão Acordada |
| :--- | :--- |
| **Escopo Territorial e Abrangência do MVP** | O sistema será restrito exclusivamente à circunscrição do **Tribunal de Justiça do Distrito Federal e dos Territórios (TJDFT)**. Integrações com outros estados (ex.: TJRS, TJSP), esferas federais ou tribunais superiores (STJ, STF, TST) foram despriorizadas e retiradas do escopo inicial. |
| **Prazo Final de Entrega do MVP** | A primeira entrega funcional e validada deve ocorrer até **dezembro de 2026**, visando o cumprimento do cronograma de TCC. O escopo foi blindado para contemplar apenas as funcionalidades essenciais. |
| **Estratégia de Integração com o Tribunal** | Priorização estrita do consumo de **APIs e Web Services oficiais disponibilizados pelo TJDFT**, obtidos através do portal de Tecnologia da Informação do tribunal. A abordagem de *web scraping* foi descartada como arquitetura primária e mantida estritamente como contingência emergencial. |
| **Fonte Primária de Publicações** | O monitoramento de publicações basear-se-á na consulta pelo número de inscrição da **OAB** no Diário Administrativo do TJDFT, espelhando a sistemática do Recorte Digital conveniado da OAB. |
| **Uso de Inteligência Artificial** | Adoção do modelo de IA **Claude (Anthropic)** com habilidade/skill jurídica pré-configurada para ler o texto integral das decisões judiciais, identificar comandos e prazos, e auxiliar na estruturação de minutas de petição (sempre sob supervisão do advogado). |
| **Regra de Contagem de Prazos (CPC)** | Implementação formal da regra legal: **Data de Disponibilização (D0)** $\rightarrow$ **Data de Publicação Oficial (D1 = 1º dia útil subsequente)** $\rightarrow$ **Início da Contagem (D2 = 1º dia útil seguinte à publicação)**, computando exclusivamente dias úteis. |
| **Política de Alertas Preventivos** | Implementação de alertas configuráveis com gatilhos de aviso com **48 horas e 3 dias de antecedência** ao vencimento do prazo. |
| **Autenticação e Permissões** | Implementação de módulo de segurança para credenciais e emulação de acesso via dados da OAB e autenticadores (2FA / tokens / certificados digitais), distinguindo consulta pública (limitada) de consulta por advogado habilitado. |
| **Processos em Segredo de Justiça** | Em processos gravados sob segredo de justiça, cujo acesso integral aos autos exige peticionamento de habilitação prévia, o sistema apoiar-se-á exclusivamente no teor disponibilizado na publicação pública oficial. |
| **Workflow de Triagem Interna** | Desenvolvimento de um fluxo de status interno no escritório (*workflow*): publicações novas, prazos em andamento, prazo cumprido, ciente sem manifestação e arquivado/sem interesse. |
| **Formato da Aplicação no MVP** | Foco primário em uma **Aplicação Web responsiva**. A criação de aplicativo mobile nativo foi mantida como melhoria para versões pós-MVP. |

---

## 5. Requisitos do Sistema

### 5.1. Requisitos Funcionais

- **RF01 - Captura de Publicações por OAB:** O sistema deve buscar e capturar periodicamente as publicações judiciais emitidas no Diário Administrativo do TJDFT utilizando o número de inscrição da OAB do advogado.
- **RF02 - Consulta e Sincronização com o PJe:** O sistema deve consultar os dados processuais e o rol de andamentos no PJe do TJDFT por meio de suas APIs/Web Services ou serviço de andamento PUSH.
- **RF03 - Cálculo Automatizado de Prazos Processuais:** O sistema deve calcular automaticamente a data final de vencimento dos prazos respeitando a regra do Código de Processo Civil (CPC):
  - Identificar a *Data de Disponibilização*;
  - Definir a *Data de Publicação* (primeiro dia útil subsequente à disponibilização);
  - Fixar o *Início do Prazo* (primeiro dia útil seguinte à publicação oficial);
  - Computar apenas dias úteis de expediente forense, descontando finais de semana e feriados oficiais.
- **RF04 - Gestão de Alertas e Gatilhos Preventivos:** O sistema deve disparar notificações automáticas no painel com antecedência parametrizável (ex.: 3 dias e 48 horas antes do término fatal do prazo).
- **RF05 - Esteira de Gestão e Triagem (Workflow):** O sistema deve disponibilizar ações para o usuário classificar o andamento como "Novo", "Em Análise", "Prazo Cumprido", "Ciente/Sem Manifestação" ou "Arquivado", removendo itens resolvidos da visão principal de pendências.
- **RF06 - Trava e Confirmação de Tomada de Ciência:** O sistema deve emitir um alerta com pedido de confirmação explícita antes que o usuário tome ciência formal de despachos/decisões no PJe, alertando sobre a deflagração antecipada do prazo.
- **RF07 - Fragmentação e Leitura de Decisões via IA:** O sistema deve integrar-se à API de IA (Claude) para realizar o *parsing* do teor textual da decisão, identificando prazos expressos, comandos do magistrado e a condição das partes (polo ativo/passivo).
- **RF08 - Geração Assistida de Minutas de Petição:** O sistema deve gerar rascunhos estruturados de petições (como manifestações simples ou cumprimento de prazos) a partir do contexto da decisão e do histórico do processo, disponibilizando-os para edição e validação do advogado.
- **RF09 - Tratamento Especial para Segredo de Justiça:** O sistema deve identificar processos com restrição de sigilo/segredo de justiça, restringindo o processamento aos dados publicizados do Diário Oficial e sinalizando a necessidade de habilitação nos autos.
- **RF10 - Dashboard e Visualização por Acervo:** O sistema deve exibir um painel gerencial contendo o acervo do advogado categorizado por fórum/circunscrição (ex.: Fórum de Brasília, José Leal Fagundes, Águas Claras, Sobradinho), destacando processos com pedidos urgentes (tutelas de urgência e medidas cautelares).

### 5.2. Requisitos Não Funcionais

- **RNF01 - Segurança e Criptografia de Credenciais:** As credenciais de acesso do advogado (número OAB, senhas de portais, chaves de API e certificados digitais) devem ser armazenadas com criptografia em repouso de padrão forte (AES-256) e transacionadas estritamente sob canais seguros TLS 1.3 (HTTPS), atendendo aos requisitos da LGPD.
- **RNF02 - Integração via Padrões Oficiais:** O sistema deve utilizar prioritariamente protocolos REST / Web Services SOAP oficiais fornecidos pela Secretaria de Tecnologia da Informação do TJDFT, isolando as chamadas em camadas desacopladas (*Adapter Pattern*).
- **RNF03 - Resiliência e Tolerância a Falhas:** A camada de integração externa deve conter rotinas de retentativa com recuo exponencial (*exponential backoff*), tratamento de indisponibilidade momentânea dos servidores do tribunal e filas assíncronas para processamento em segundo plano.
- **RNF04 - Desempenho e Tempo de Resposta:** A listagem e filtragem do acervo de processos local deve responder em até 2 segundos. O processamento assíncrono de decisões via IA não deve impactar a fluidez da interface web.
- **RNF05 - Usabilidade e Familiaridade Visual:** A interface web deve ser responsiva e apresentar organização ergonômica semelhante aos padrões reconhecidos pelo advogado no PJe e Recorte Digital, minimizando a curva de aprendizado.
- **RNF06 - Auditoria e Rastreabilidade:** Todas as ações críticas (tomada de ciência, marcação de prazo como cumprido, geração de petições) devem gerar registros imutáveis de log contendo carimbo de data/hora e identificação do operador.
- **RNF07 - Conformidade com Normativas Judiciais:** O algoritmo de cálculo de prazos deve permitir parametrização e atualização em conformidade com resoluções do Conselho Nacional de Justiça (CNJ) e portarias de feriados/suspensões de prazos do TJDFT.

---

## 6. Plano de Ação

| Item | O que fazer (Tarefa) | Responsável | Prazo Estimado / Status |
| :---: | :--- | :--- | :--- |
| **01** | **Pesquisa de APIs e Web Services do TJDFT:** Acessar a página de Tecnologia da Informação do TJDFT encaminhada pelo cliente, baixar a documentação de Web Services/APIs públicas e mapear os métodos de consulta processual e autenticação. | Equipe de Desenvolvimento (Gustavo e Time Técnico) | Semana 1 |
| **02** | **Estudo de Viabilidade de Autenticação:** Avaliar os requisitos técnicos de segurança do PJe (certificação digital A1/A3, autenticador 2FA/token) e definir a estratégia de emulação de sessão ou uso de credenciais seguras. | Equipe de Desenvolvimento (Especialista em Segurança) | Semana 1 |
| **03** | **Coleta de Dados de Teste com o Cliente:** Obter com o Dr. Fabiano os números de OAB, exemplos de processos reais ativos e modelos de decisões para calibração dos testes de integração. | Gustavo / Dr. Fabiano | Imediato |
| **04** | **Construção do Módulo de Cálculo de Prazos (CPC):** Desenvolver e testar unitariamente o algoritmo de cálculo de prazos em dias úteis, incluindo calendário de feriados do DF e a regra de transição Disponibilização $\rightarrow$ Publicação $\rightarrow$ Início do Prazo. | Equipe de Desenvolvimento | Semana 2 |
| **05** | **Prototipação da Integração com IA (Claude):** Configurar chamada à API do Claude (Anthropic), estruturar os prompts jurídicos especializados para fragmentação de decisões e extração de comandos de prazo. | Equipe de Desenvolvimento | Semana 2 - Semana 3 |
| **06** | **Contato Institucional com a TI do TJDFT (se necessário):** Verificar viabilidade de agendamento de visita técnica ou contato via canais oficiais da unidade de TI do tribunal para esclarecimento de dúvidas sobre credenciamento de APIs. | Equipe de Desenvolvimento | Semana 2 |
| **07** | **Implementação do Workflow e Dashboard:** Desenvolver a interface web para exibição do acervo, triagem de publicações, alertas de 48h/3 dias e controle de status ("Cumprido" / "Pendente"). | Equipe de Desenvolvimento | Semana 3 - Semana 4 |
| **08** | **Reuniões de Alinhamento e Homologação:** Realizar reuniões quinzenais com o Dr. Fabiano (de segunda a quarta, entre 14h e 17h, ou via mensagens de áudio) para validação contínua dos protótipos e ajustes de regras de negócio. | Dr. Fabiano e Equipe Técnica | Quinzenal |
| **09** | **Consolidação do MVP e Documentação do TCC:** Finalizar a integração ponta a ponta para homologação e submissão do trabalho acadêmico. | Equipe de Desenvolvimento e Nelson | Dezembro de 2026 |

---
*Documento gerado e revisado a partir da análise das transcrições técnicas das reuniões de alinhamento do Projeto Juriscope.*
