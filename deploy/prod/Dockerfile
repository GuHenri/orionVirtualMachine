# Imagem única de PRODUÇÃO (api, worker, web e migrations); o docker-compose.yml escolhe o comando de cada serviço.
# Multi-arquitetura: roda na VM Ampere (arm64) da Oracle e em x86.
FROM node:22-bookworm-slim
ENV NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production
WORKDIR /app
# O .dockerignore da raiz exclui .git, node_modules, .env e *.local.
COPY . .
# devDependencies ficam: a API e o worker rodam com tsx. NODE_ENV só vale depois da instalação.
RUN NODE_ENV=development npm ci --no-audit --no-fund && npm run build -w @juridico-ia/web \
  && chown -R node:node /app/apps/web/.next
USER node
EXPOSE 3000 3001
