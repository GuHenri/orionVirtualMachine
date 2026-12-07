# Relay DJEN no PC (Brasil)

O DJEN devolve 403 para a VM do Azure (restrição geográfica). Este relay roda no PC e repassa **somente**
`GET /api/v1/comunicacao` e `/api/v1/comunicacao/tribunal` do TJDFT. A API/worker do Azure só trocam `DJEN_URL`; o
`DjenClient` não muda.

**Estado atual: mock.** Dados sintéticos; o modo real exige `DJEN_REAL_ACK` (confirmação do CNJ).

## Testar localmente
```
cd deploy/relay-pc
docker compose --profile local up -d --build
curl "http://127.0.0.1:8080/api/v1/comunicacao?siglaTribunal=TJDFT&numeroOab=12345&ufOab=DF&itensPorPagina=5"
```
Cenários por número de OAB: `40300`→403, `42900`→429 (Retry-After 60), `50000`→500, `99999`→vazio; outros → 23 comunicações.

Para a API local usar o relay: `DJEN_URL=http://127.0.0.1:8080/api/v1/comunicacao` (e `LEGAL_LAB_ENABLED=true`).

## Ligar ao Azure (Tailscale)
1. Painel Tailscale → ACL: `tagOwners` para `tag:orion-vm` e `tag:djen-relay`; regra `src tag:orion-vm → dst tag:djen-relay:8080`.
   Desligue a expiração de chave dos dois nós.
2. PC: gere uma auth key (uso único, tag `tag:djen-relay`) → `.env` (`TS_AUTHKEY`) → `docker compose --profile tailscale up -d --build`.
3. VM Azure: `curl -fsSL https://tailscale.com/install.sh | sh` e `sudo tailscale up --advertise-tags=tag:orion-vm --authkey=<chave com tag>`.
4. VM: `curl http://<IP 100.x do djen-relay>:8080/health` deve responder.
5. VM: **nunca em produção** (o mock valida qualquer OAB). Só no stack isolado `~/orion-mock` (RUNBOOK, "Relay DJEN"): `DJEN_URL=http://<IP 100.x>:8080/api/v1/comunicacao` no `.env` dele.
Nenhuma porta nova no NSG do Azure (só saída). O PC precisa ficar ligado e com o Docker Desktop iniciando no boot.
