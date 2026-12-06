# Divisão do deploy entre 2 pessoas (Azure)

Passo a passo técnico de cada item: [`RUNBOOK.md`](RUNBOOK.md). Endereço definitivo: `https://orionjuridico.duckdns.org`.

## Combinado
1. **Quem é o dono de cada conta** (Azure, DuckDNS, Resend, Google Cloud, Play Console). Cada conta fica com UMA pessoa.
2. **Canal seguro para segredos** (gerenciador de senhas ou mensagem que se apaga). Chaves de API, `.env` e chave SSH **nunca** vão no GitHub, no chat do projeto nem em print.

## Pessoa 1 — Infraestrutura (servidor no ar)
Entrega: `https://orionjuridico.duckdns.org/login` abrindo com HTTPS e `bash verificar.sh` sem falhas.

| # | Tarefa | Onde |
| --- | --- | --- |
| 1 | Conferir o checklist do Azure: IP estático, NSG com TCP 22/80/443, desligamento automático desativado | portal.azure.com (RUNBOOK §0) |
| 2 | Conferir que o DuckDNS aponta para o IP da VM | duckdns.org |
| 3 | Swap, `docker ps` sem erro de permissão | SSH (RUNBOOK §0) |
| 4 | Clonar o repositório, `bash gerar-env.sh orionjuridico.duckdns.org`, `docker compose up -d --build` | SSH (RUNBOOK §1) |
| 5 | `bash verificar.sh`; abrir o site de fora; testar `sudo reboot` | SSH + navegador |
| 6 | `bash instalar-backup.sh`, testar o backup e guardar `.env` + `backups/` fora da VM | SSH + PC (RUNBOOK §4) |
| 7 | Quando a Pessoa 2 entregar: preencher `RESEND_API_KEY`/`MAIL_FROM` no `.env` e `docker compose up -d` | SSH |

**Antes do item 4:** o branch com `deploy/prod/` precisa estar no GitHub (commit e push, aprovados pelo responsável).
**Entrega à Pessoa 2:** o aviso de que o site está no ar e de quando o servidor for atualizado.

## Pessoa 2 — E-mail, app Android e validação
Entrega: AAB atualizado apontando para o endereço definitivo, cadastro funcionando e a lista de funções ligadas.

| # | Tarefa | Onde |
| --- | --- | --- |
| 1 | (Quando for resolver) criar conta e **API Key** do Resend; sem domínio próprio verificado só entrega ao e-mail do dono da conta | resend.com |
| 2 | Passar a chave à Pessoa 1 pelo canal seguro | — |
| 3 | Subir o `versionCode` em `mobile/android/app/build.gradle.kts` para um valor **maior que o último enviado à Play Console** (hoje o repositório está em `7`) | repositório (commit é com o responsável) |
| 4 | Gerar o AAB assinado: `.\build-release-aab.ps1 -ClientId "…" -WebUrl "https://orionjuridico.duckdns.org"` | PC com JDK 17 e Android SDK |
| 5 | Testar: site no celular, cadastro e a área Sistema do app (o link de confirmação só chega com o Resend configurado; sem ele a conta nova fica presa em `/confirmar-email`) | celular |
| 6 | Decidir (e pedir à Pessoa 1) quais funções ligar: Prazos, busca por OAB; laboratório e IA exigem revisão de LGPD | `.env` (RUNBOOK §7) |
| 7 | Enviar o AAB à Play Console | play.google.com/console |

**Pode começar já:** itens 1–3. **Item 4 em diante** depende do site no ar.

## Pontos de entrega entre vocês
1. Pessoa 1 → Pessoa 2: "`/login` abre com HTTPS e o `verificar.sh` passou".
2. Pessoa 2 → Pessoa 1: chave do Resend (canal seguro), quando existir.
3. Pessoa 2 → Pessoa 1: funções a ligar; Pessoa 1 edita o `.env` e reinicia.
4. Pessoa 1 → Pessoa 2: confirmação de que a cópia externa dos backups funciona (antes de qualquer dado real).
