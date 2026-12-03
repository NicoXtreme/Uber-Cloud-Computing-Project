FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS base
WORKDIR /app

FROM base AS manifests
COPY package.json package-lock.json ./
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/messaging/package.json ./packages/messaging/
COPY apps/svc-08-notifications/package.json ./apps/svc-08-notifications/

FROM manifests AS build
RUN npm ci --include-workspace-root --workspace @uber-prototype/svc-08-notifications
COPY tsconfig.base.json ./
COPY apps/svc-08-notifications/tsconfig.json ./apps/svc-08-notifications/
COPY apps/svc-08-notifications/src ./apps/svc-08-notifications/src
COPY packages/messaging/tsconfig.json ./packages/messaging/
COPY packages/messaging/src ./packages/messaging/src
RUN npm run build --workspace @uber-prototype/svc-08-notifications && npm run build --workspace @uber-prototype/messaging

FROM manifests AS production-dependencies
RUN npm ci --omit=dev --workspace @uber-prototype/contracts --workspace @uber-prototype/svc-08-notifications

FROM base AS runtime
ENV NODE_ENV=production
COPY packages/contracts/scripts ./packages/contracts/scripts
COPY packages/contracts/events ./packages/contracts/events
COPY infra/local/elasticmq/routing.mjs ./infra/local/elasticmq/routing.mjs
COPY apps/svc-08-notifications/scripts ./apps/svc-08-notifications/scripts
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=production-dependencies /app/packages/contracts ./packages/contracts
COPY --from=production-dependencies /app/apps/svc-08-notifications ./apps/svc-08-notifications
COPY --from=build /app/apps/svc-08-notifications/dist ./apps/svc-08-notifications/dist

COPY --from=build /app/packages/messaging/dist ./packages/messaging/dist
COPY packages/messaging/package.json ./packages/messaging/
USER node
HEALTHCHECK --interval=10s --timeout=2s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.SVC_08_PORT ?? 3008) + '/health/live').then(response => { if (!response.ok) process.exitCode = 1; }).catch(() => { process.exitCode = 1; })"]
CMD ["node", "apps/svc-08-notifications/dist/server.js"]
