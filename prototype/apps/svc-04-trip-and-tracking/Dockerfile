FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS base
WORKDIR /app

FROM base AS manifests
COPY package.json package-lock.json ./
COPY apps/svc-04-trip-and-tracking/package.json ./apps/svc-04-trip-and-tracking/

FROM manifests AS build
RUN npm ci --include-workspace-root --workspace @uber-prototype/svc-04-trip-and-tracking
COPY tsconfig.base.json ./
COPY apps/svc-04-trip-and-tracking/tsconfig.json ./apps/svc-04-trip-and-tracking/
COPY apps/svc-04-trip-and-tracking/src ./apps/svc-04-trip-and-tracking/src
RUN npm run build --workspace @uber-prototype/svc-04-trip-and-tracking

FROM manifests AS production-dependencies
RUN npm ci --omit=dev --workspace @uber-prototype/svc-04-trip-and-tracking

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=production-dependencies /app/apps/svc-04-trip-and-tracking ./apps/svc-04-trip-and-tracking
COPY --from=build /app/apps/svc-04-trip-and-tracking/dist ./apps/svc-04-trip-and-tracking/dist

COPY apps/svc-04-trip-and-tracking/scripts ./apps/svc-04-trip-and-tracking/scripts
COPY infra/local/elasticmq/routing.mjs ./infra/local/elasticmq/routing.mjs
USER node
HEALTHCHECK --interval=10s --timeout=2s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.SVC_04_PORT ?? 3004) + '/health/live').then(response => { if (!response.ok) process.exitCode = 1; }).catch(() => { process.exitCode = 1; })"]
CMD ["node", "apps/svc-04-trip-and-tracking/dist/server.js"]