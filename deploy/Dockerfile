# Ambiente de demonstração do Orion Jurídico: PostgreSQL 16 (pgvector) + API + worker + web em um único contêiner.
# Dados SINTÉTICOS e descartáveis: o banco é recriado a cada início. Não usar com dados reais.
FROM node:22-bookworm-slim AS node

FROM pgvector/pgvector:pg16
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
  && useradd --system --create-home orion

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
RUN npm ci --no-audit --no-fund && npm run build -w @juridico-ia/web && chown -R orion:orion apps/web/.next

ENV NODE_ENV=production PORT=10000
EXPOSE 10000
ENTRYPOINT ["bash", "/app/deploy/start.sh"]
CMD []
