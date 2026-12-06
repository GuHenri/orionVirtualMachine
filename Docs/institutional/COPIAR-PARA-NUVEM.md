# Roteiro: levar as correções da cópia local para o Google Docs

Fonte do texto: `Docs/institutional/2026_2-AN-CC-PIIV-Orion.md` (já corrigido).
Ao colar no Google Docs, use **Ctrl+Shift+V** (colar sem formatação) e aplique o estilo do documento.

## A. Copiar texto (seção → o que fazer)

| # | Onde no Google Docs | Ação |
|---|---|---|
| 1 | Capa | Trocar a data para `BRASÍLIA, 23 de novembro de 2026` (atualizar de novo na entrega final) |
| 2 | Glossário | Substituir a lista inteira pela nova (36 termos, em ordem alfabética; o JWT saiu porque não aparece no texto) |
| 3 | 3. Problema/Oportunidade | Trocar o subtítulo `2.2 Oportunidade` por `3.2 Oportunidade`; adicionar as citações `(BRASIL, 2015)` no parágrafo do cálculo de prazos e `(SWELLER; AYRES; KALYUGA, 2011; MARK; GUDITH; KLOCKE, 2008)` no fim da frase sobre "alternância contínua de telas" |
| 4 | 5. Cenários | Política/Realista: `(BRASIL, 2020; BRASIL, 2023)` → `(CNJ, 2020; BRASIL, 2023)`. Econômica/Otimista: `(CHOPRA; KENDALL, 2020)` → `(AB2L, 2023)` |
| 5 | 6. Benefícios | 1º parágrafo: incluir "que pode gerar responsabilidade civil do advogado perante o cliente (VENOSA, 2021)". Último parágrafo: incluir `(BRASIL, 2018)` após LGPD e "nos autos (BRASIL, 1994)" no fim |
| 6 | 8. Cronograma | Apagar a última linha vazia da tabela |
| 7 | 9. Requisitos Funcionais | Substituir a coluna Descrição de RF001 a RF018 (mesmos códigos, agora no formato ator + verbo + objeto + dados) |
| 8 | 13.1 Testes Internos | Substituir os parágrafos "Estratégia" e "Evidência de execução" (menos jargão técnico) |
| 9 | 15. Bibliografia | Apagar o texto de instrução entre colchetes e substituir a lista inteira (ABNT, ordem alfabética, títulos em **negrito**, "Acesso em:"; a referência CHOPRA foi removida) |
| 10 | Apêndice I | Apagar o texto de instrução entre colchetes e substituir a lista inteira. **Preencher os 3 campos marcados com `[...]`**: ferramenta de prototipação, origem dos dados do dashboard e ferramentas de marketing |

## B. Ajustes que só dá para fazer no Google Docs

1. **Títulos vazios:** clicar em cada linha vazia antes de Sumário, Glossário, Descrição, Requisitos Funcionais, Requisitos Não Funcionais, Protótipo, Bibliografia e Apêndice, e mudar o estilo para **Texto normal**. Se a linha serve para pular página, use **Inserir → Quebra → Quebra de página**.
2. **Protótipo Visual:** as imagens estão dentro do título. Coloque o cursor depois de "Protótipo Visual", dê Enter e aplique **Texto normal** na linha das imagens. Em cada imagem, adicione uma legenda: "Figura N – Tela X".
3. **Legibilidade das imagens:** se algum print estiver pequeno, coloque uma imagem por página, na largura total.
4. **Sumário:** clique no sumário e depois em **Atualizar** (ícone ⟳) depois de tudo acima.
5. **Comentários do professor:** abra **Comentários (ícone 💬) → Todos** e resolva um por um. A cópia baixada não traz comentários, então não consegui ver quais são.
6. **Links:** clique em cada link em uma janela anônima. GitHub e GitHub Projects só abrem para quem tem acesso (o repo é privado); confirme que o professor tem.

## C. Pontos para confirmar (não alterei)

- **Stakeholder:** nome fantasia "F&N Advogados **Associados**" e razão social "Sociedade **Individual** de Advocacia". Conferir com o Termo de Anuência assinado e o CNPJ.
- **Bibliografia a verificar na fonte:** FGV DIREITO SP (2022), OAB (2022) e VENOSA (título e edição). Se não acharem a obra exata, troquem por uma fonte encontrada ou removam a referência e a citação.
- **RF013:** agora diz que o gestor concede e revoga o acesso por processo. Confirmar que é isso que o sistema faz ou fará.
- **Tabelas da 13.1/13.2:** os nomes dos casos seguem os títulos do Qase e ainda têm termos técnicos (HttpOnly, CSRF, 429, lease…). Simplifiquem nos dois lugares ou deixem como estão.
