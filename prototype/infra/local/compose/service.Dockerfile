FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS base
ARG SERVICE_PATH
WORKDIR /app

FROM base AS manifests
COPY package.json package-lock.json ./
COPY packages/contracts/package.json ./packages/contracts/
COPY ${SERVICE_PATH}/package.json ./${SERVICE_PATH}/

FROM manifests AS build
RUN npm ci --include-workspace-root --workspace "./${SERVICE_PATH}"
COPY tsconfig.base.json ./
COPY ${SERVICE_PATH}/tsconfig.json ./${SERVICE_PATH}/
COPY ${SERVICE_PATH}/src ./${SERVICE_PATH}/src
COPY apps ./apps
RUN npm run build --workspace "./${SERVICE_PATH}" && if [ -d "${SERVICE_PATH}/scripts" ]; then cp -r "${SERVICE_PATH}/scripts" "${SERVICE_PATH}/dist/"; fi

FROM manifests AS dependencies
RUN npm ci --omit=dev --workspace @uber-prototype/contracts --workspace "./${SERVICE_PATH}"

FROM base AS runtime
ENV NODE_ENV=production
COPY packages/contracts/scripts ./packages/contracts/scripts
COPY packages/contracts/events ./packages/contracts/events
COPY infra/local/elasticmq/routing.mjs ./infra/local/elasticmq/routing.mjs
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=dependencies /app/packages/contracts ./packages/contracts
COPY --from=dependencies /app/${SERVICE_PATH} ./${SERVICE_PATH}
COPY --from=build /app/${SERVICE_PATH}/dist ./${SERVICE_PATH}/dist
RUN if [ -d "${SERVICE_PATH}/dist/scripts" ]; then mv "${SERVICE_PATH}/dist/scripts" "${SERVICE_PATH}/scripts"; fi
WORKDIR /app/${SERVICE_PATH}
USER node
CMD ["node", "dist/server.js"]
