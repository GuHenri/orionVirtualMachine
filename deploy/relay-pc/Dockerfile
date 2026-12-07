# Relay DJEN (roda no PC no Brasil). Contexto de build: raiz do repositório.
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
RUN npm init -y >/dev/null && npm install --no-audit --no-fund tsx@4
COPY apps/djen-relay/src ./src
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["npx", "tsx", "src/main.ts"]
