FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS base
WORKDIR /app

FROM base AS manifests
COPY package.json package-lock.json ./
COPY apps/svc-01-account-and-driver/package.json ./apps/svc-01-account-and-driver/

FROM manifests AS build
RUN npm ci --include-workspace-root --workspace @uber-prototype/svc-01-account-and-driver
COPY tsconfig.base.json ./
COPY apps/svc-01-account-and-driver/tsconfig.json ./apps/svc-01-account-and-driver/
COPY apps/svc-01-account-and-driver/src ./apps/svc-01-account-and-driver/src
RUN npm run build --workspace @uber-prototype/svc-01-account-and-driver

FROM manifests AS production-dependencies
RUN npm ci --omit=dev --workspace @uber-prototype/svc-01-account-and-driver

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=production-dependencies /app/apps/svc-01-account-and-driver ./apps/svc-01-account-and-driver
COPY --from=build /app/apps/svc-01-account-and-driver/dist ./apps/svc-01-account-and-driver/dist
COPY apps/svc-01-account-and-driver/scripts ./apps/svc-01-account-and-driver/scripts
COPY apps/svc-01-account-and-driver/migrations ./apps/svc-01-account-and-driver/migrations

USER node
HEALTHCHECK --interval=10s --timeout=2s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.SVC_01_PORT ?? 3001) + '/health/live').then(response => { if (!response.ok) process.exitCode = 1; }).catch(() => { process.exitCode = 1; })"]
CMD ["sh", "-c", "node apps/svc-01-account-and-driver/scripts/migrate.mjs && exec node apps/svc-01-account-and-driver/dist/server.js"]