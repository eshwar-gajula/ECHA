# For production, supply an approved digest-pinned Node 24 image via NODE_IMAGE.
ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE} AS build
WORKDIR /build
COPY infra/worker/package.json infra/worker/package-lock.json infra/worker/tsconfig.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY src/remote-worker-main.ts src/remote-worker-client.ts src/remote-worker-ollama.ts \
     src/remote-worker-isolation.ts src/remote-worker-processor-thread.ts src/remote-numeric-stats.ts \
     src/secret-redaction.ts src/workspace-policy.ts ./src/
RUN ./node_modules/.bin/tsc -p tsconfig.json

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /build/dist ./dist
COPY --chown=node:node infra/worker/entrypoint.mjs ./entrypoint.mjs
RUN printf '{"type":"module"}\n' > package.json
USER node
ENTRYPOINT ["node", "--disable-proto=throw", "/app/entrypoint.mjs"]
