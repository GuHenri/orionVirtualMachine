# Relay DJEN no PC (Brasil)

O DJEN devolve 403 para a VM do Azure (restrição geográfica por país). Este relay roda no PC e repassa **somente**
`GET /api/v1/comunicacao` e `/api/v1/comunicacao/tribunal` do TJDFT (até 20 requisições por minuto, sem registrar o
conteúdo das consultas). A API e o worker do Azure só trocam `DJEN_URL`; o `DjenClient` não muda.

## Modos (`DJEN_UPSTREAM`)
| Modo | O que faz | Quando usar |
| --- | --- | --- |
| `mock` (padrão) | Responde com dados **sintéticos** (OAB `40300`→403, `42900`→429, `50000`→500, `99999`→vazio, outras→23 itens) | Testes e validação de falhas |
| `real` | Repassa ao DJEN oficial. **Só sobe com `DJEN_REAL_ACK`** preenchido | Uso real, depois da autorização do CNJ |

Em 2026-12-07 o responsável informou que o CNJ autoriza este modelo (ver D-052 no `decision-log.md`). O texto de
`DJEN_REAL_ACK` é o registro dessa confirmação; sem ele o modo real recusa subir. **O mock nunca deve atender a
produção** (responde `FOUND` para qualquer OAB e gravaria dados sintéticos no banco).

## Subir no PC (Docker Desktop ligado)
Crie `deploy/relay-pc/.env` (ignorado pelo Git; modelo em `.env.example`):
```
DJEN_UPSTREAM=real
DJEN_REAL_ACK=<texto que registra a autorização do CNJ>
TS_AUTHKEY=<chave de uso único com tag:djen-relay; só na 1ª subida>
```
Depois, da raiz do repositório:
```
npm run relay:up        # relay + sidecar Tailscale (perfil tailscale), com build
npm run relay:status    # relay-ts "healthy", tailscale "Up"
npm run relay:down      # para (docker compose stop); NÃO apaga o volume tsstate
npm run relay:local     # teste sem Tailscale, só em http://127.0.0.1:8080 (mock por padrão)
```
Os contêineres usam `restart: unless-stopped`: voltam quando o Docker Desktop abre. Configure o Docker Desktop para iniciar
com o Windows. **Não use `docker compose down -v`**: apaga a identidade do nó Tailscale (seria preciso nova auth key).
A chave `TS_AUTHKEY` só é usada na primeira subida; depois pode ser apagada do `.env`.

## Ligar ao Azure (Tailscale)
1. Painel Tailscale → ACL: `tagOwners` para `tag:orion-vm` e `tag:djen-relay`; regra `src tag:orion-vm → dst tag:djen-relay:8080`.
   Desligue a expiração de chave dos dois nós.
2. PC: gere uma auth key (uso único, tag `tag:djen-relay`), ponha em `.env` e rode `npm run relay:up`.
3. VM Azure: `curl -fsSL https://tailscale.com/install.sh | sh` e
   `sudo tailscale up --hostname=orion-vm --advertise-tags=tag:orion-vm --shields-up --accept-dns=false --accept-routes=false --ssh=false --authkey=<chave com tag>`.
4. IP do relay: `docker exec orion-djen-relay-tailscale-1 tailscale ip -4` (atual: `100.105.5.1`, porta `8080`).
5. VM: `DJEN_URL=http://<IP 100.x>:8080/api/v1/comunicacao` no **`.env`** de `deploy/prod` (não no `integracoes.env`: o compose
   ignora ali) e `docker compose up -d api worker` (sem rebuild, sem apagar volumes).
6. Conferir de dentro da API: `docker compose exec -T api node -e "fetch('http://<IP>:8080/health').then(r=>r.text()).then(console.log)"`
   deve mostrar `"upstream":"real"`. O `verificar.sh` avisará "endereço não oficial": é esperado com o relay.

Nenhuma porta nova no NSG do Azure (só saída). O PC precisa ficar ligado; sem ele a VM mostra o DJEN como "indisponível".
Rollback: remova `DJEN_URL` do `.env` da VM e rode `docker compose up -d api worker`.
