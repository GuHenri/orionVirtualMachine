# Exemplos de cálculo conferidos manualmente (oráculo independente)

Estes resultados foram derivados **à mão**, a partir (a) da tabela oficial do TJDFT para 2026 e da Portaria Conjunta 105/2025 e (b) dos arts. 219, 220 e 224 do CPC e da Lei 11.419/2006 art. 4º, **antes** de o motor existir. Os testes do módulo comparam o motor com esta tabela; não a geram. Datas em calendário civil (fuso America/Sao_Paulo). Dia da semana conferido por contagem a partir de 01/01/2026 (quinta-feira).

Convenção: D0 = disponibilização; D1 = 1º dia útil seguinte (publicação); D2 = 1º dia **contável** seguinte a D1 e **dia 1** da contagem; dias contáveis = com expediente, fora de feriado/recesso verificados e fora de 20/12–20/01.

| # | Caso | D0 | D1 | D2 | Prazo | Vencimento | Status esperado |
|---|---|---|---|---|---|---|---|
| 1 | Segunda-feira | seg 02/02/2026 | ter 03/02 | qua 04/02 | 5 úteis (04,05,06,09,10) | **ter 10/02/2026** | SUGGESTED |
| 2 | Sexta-feira, com feriado forense na contagem | sex 06/02/2026 | seg 09/02 | ter 10/02 | 5 úteis (10,11,12,13; 16–18 Carnaval excluídos; 19) | **qui 19/02/2026** | SUGGESTED |
| 3 | 15 dias úteis atravessando o Carnaval | seg 02/02/2026 | ter 03/02 | qua 04/02 | 15 úteis (04,05,06 · 09–13 · 19,20 · 23–27) | **sex 27/02/2026** | SUGGESTED |
| 4 | Vencimento nominal em feriado (dias corridos, norma específica) | seg 13/04/2026 | ter 14/04 | qua 15/04 | 7 corridos → dia 7 = ter 21/04 (Tiradentes) | **qua 22/04/2026** | REQUIRES_REVIEW (regime) |
| 5 | Suspensão extraordinária (evento de teste, 10–12/03 suspende prazos) | seg 02/03/2026 | ter 03/03 | qua 04/03 | 5 úteis (04,05,06,09,13) | **sex 13/03/2026** | SUGGESTED |
| 6 | Início dentro de 20/12–20/01 | ter 13/01/2026 | qua 14/01 | **qua 21/01** (janela até 20/01) | 5 úteis (21,22,23,26,27) | **ter 27/01/2026** | SUGGESTED |
| 7 | Atravessa a mudança de ano e a suspensão (calendário 2027 SINTÉTICO, sem eventos, só em teste) | qua 09/12/2026 | qui 10/12 | sex 11/12 | 15 úteis (11,14–18 =6 · 21,22/01 · 25–29/01 · 01,02/02) | **ter 02/02/2027** | SUGGESTED (teste) |
| 8 | Dias corridos que caem em domingo | seg 02/03/2026 | ter 03/03 | qua 04/03 | 12 corridos → dia 12 = dom 15/03 | **seg 16/03/2026** | REQUIRES_REVIEW (regime) |
| 9 | Dias corridos que caem em dia útil | seg 02/03/2026 | ter 03/03 | qua 04/03 | 10 corridos → dia 10 = sex 13/03 | **sex 13/03/2026** | REQUIRES_REVIEW (regime) |
| 10 | Ponto facultativo `UNVERIFIED` (20/04) muda o resultado | qui 16/04/2026 | sex 17/04 | seg 20/04 (se útil) ou qua 22/04 (se não útil; 21/04 é feriado) | 3 úteis | **qui 23/04** (cenário aberto: 20,22,23) ou **sex 24/04** (fechado: 22,23,24) | REQUIRES_REVIEW com as duas datas |
| 11 | Calendário inexistente para o ano do prazo | seg 14/12/2026 | ter 15/12 | qua 16/12 | 5 úteis cruzam 20/12 e exigem 2027 | — | CALENDAR_GAP |
| 12 | Ano sem calendário na própria disponibilização | qualquer data de 2025 | — | — | — | — | CALENDAR_GAP |

Verificação de dias da semana usados: 01/01/2026 = quinta; 02/02 seg; 06/02 sex; 16/02 seg; 02/03 seg; 13/04 seg; 16/04 qui; 20/04 seg; 21/04 ter; 09/12 qua; 13/01 ter; 21/01/2027 = quinta (01/01/2027 = sexta).

Pontos que dependem de revisão jurídica (não do código): (i) tratar o início dentro da janela do art. 220 como começando no 1º dia contável após 20/01 (caso 6 e 7); (ii) D1 calculado com dias de expediente mesmo durante a suspensão do art. 220; (iii) efeito dos pontos facultativos (caso 10); (iv) 30/10/2026 tratado como feriado com base na notícia oficial.
