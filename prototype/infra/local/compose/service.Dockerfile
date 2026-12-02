FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS base
ARG SERVICE_PATH
WORKDIR /app

FROM base AS manifests
COPY package.json package-lock.json ./
COPY ${SERVICE_PATH}/package.json ./${SERVICE_PATH}/

FROM manifests AS build
RUN npm ci --include-workspace-root --workspace "./${SERVICE_PATH}"
COPY tsconfig.base.json ./
COPY ${SERVICE_PATH}/tsconfig.json ./${SERVICE_PATH}/
COPY ${SERVICE_PATH}/src ./${SERVICE_PATH}/src
RUN npm run build --workspace "./${SERVICE_PATH}"

FROM manifests AS dependencies
RUN npm ci --omit=dev --workspace "./${SERVICE_PATH}"

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=dependencies /app/${SERVICE_PATH} ./${SERVICE_PATH}
COPY --from=build /app/${SERVICE_PATH}/dist ./${SERVICE_PATH}/dist
WORKDIR /app/${SERVICE_PATH}
USER node
CMD ["node", "dist/server.js"]
