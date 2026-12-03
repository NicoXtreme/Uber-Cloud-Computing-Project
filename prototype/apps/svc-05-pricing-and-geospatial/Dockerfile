FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS base
WORKDIR /app

FROM base AS manifests
COPY package.json package-lock.json ./
COPY apps/svc-05-pricing-and-geospatial/package.json ./apps/svc-05-pricing-and-geospatial/

FROM manifests AS build
RUN npm ci --include-workspace-root --workspace @uber-prototype/svc-05-pricing-and-geospatial
COPY tsconfig.base.json ./
COPY apps/svc-05-pricing-and-geospatial/tsconfig.json ./apps/svc-05-pricing-and-geospatial/
COPY apps/svc-05-pricing-and-geospatial/src ./apps/svc-05-pricing-and-geospatial/src
RUN npm run build --workspace @uber-prototype/svc-05-pricing-and-geospatial

FROM manifests AS production-dependencies
RUN npm ci --omit=dev --workspace @uber-prototype/svc-05-pricing-and-geospatial

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=production-dependencies /app/apps/svc-05-pricing-and-geospatial ./apps/svc-05-pricing-and-geospatial
COPY --from=build /app/apps/svc-05-pricing-and-geospatial/dist ./apps/svc-05-pricing-and-geospatial/dist
COPY apps/svc-05-pricing-and-geospatial/scripts ./apps/svc-05-pricing-and-geospatial/scripts
COPY apps/svc-05-pricing-and-geospatial/migrations ./apps/svc-05-pricing-and-geospatial/migrations

USER node
HEALTHCHECK --interval=10s --timeout=2s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.SVC_05_PORT ?? 3005) + '/health/live').then(response => { if (!response.ok) process.exitCode = 1; }).catch(() => { process.exitCode = 1; })"]
CMD ["sh", "-c", "node apps/svc-05-pricing-and-geospatial/scripts/migrate.mjs && exec node apps/svc-05-pricing-and-geospatial/dist/server.js"]