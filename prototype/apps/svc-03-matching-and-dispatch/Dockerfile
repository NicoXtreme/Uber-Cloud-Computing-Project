FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS base
WORKDIR /app

FROM base AS manifests
COPY package.json package-lock.json ./
COPY apps/svc-03-matching-and-dispatch/package.json ./apps/svc-03-matching-and-dispatch/

FROM manifests AS build
RUN npm ci --include-workspace-root --workspace @uber-prototype/svc-03-matching-and-dispatch
COPY tsconfig.base.json ./
COPY apps/svc-03-matching-and-dispatch/tsconfig.json ./apps/svc-03-matching-and-dispatch/
COPY apps/svc-03-matching-and-dispatch/src ./apps/svc-03-matching-and-dispatch/src
RUN npm run build --workspace @uber-prototype/svc-03-matching-and-dispatch

FROM manifests AS production-dependencies
RUN npm ci --omit=dev --workspace @uber-prototype/svc-03-matching-and-dispatch

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=production-dependencies /app/apps/svc-03-matching-and-dispatch ./apps/svc-03-matching-and-dispatch
COPY --from=build /app/apps/svc-03-matching-and-dispatch/dist ./apps/svc-03-matching-and-dispatch/dist

COPY apps/svc-03-matching-and-dispatch/scripts ./apps/svc-03-matching-and-dispatch/scripts
COPY infra/local/elasticmq/routing.mjs ./infra/local/elasticmq/routing.mjs
USER node
HEALTHCHECK --interval=10s --timeout=2s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.SVC_03_PORT ?? 3003) + '/health/live').then(response => { if (!response.ok) process.exitCode = 1; }).catch(() => { process.exitCode = 1; })"]
CMD ["node", "apps/svc-03-matching-and-dispatch/dist/server.js"]