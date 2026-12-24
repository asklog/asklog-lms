# syntax=docker/dockerfile:1
# Api image: apps/api compiled with tsc and run by plain node, as the
# non-root "node" user, with its SQL migrations. CI builds it for linux/arm64.
#
# Build from the repo root:
#   docker build -f deployment/docker/api.Dockerfile -t asklog-lms-api .

FROM node:24-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
# CI=true: pnpm refuses to purge a modules directory without a TTY unless it
# knows it is running unattended.
ENV CI=true
RUN corepack enable pnpm
WORKDIR /repo

# Fetch dependencies from the lockfile alone, so this layer stays cached until
# the lockfile changes; then copy the sources and install offline.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm fetch --ignore-scripts

COPY . .
# `pnpm deploy` assembles the api alone with a production-only node_modules,
# installed frozen from the shared lockfile (injectWorkspacePackages in
# pnpm-workspace.yaml).
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --offline --filter @asklog-lms/api... \
 && pnpm --filter @asklog-lms/api... build \
 && pnpm --filter @asklog-lms/api deploy --prod /out \
 && test -f /out/dist/server.js \
 && test -f /out/dist/db/migrate.js \
 && test -f /out/dist/scripts/ingest.js \
 && test -d /out/drizzle

FROM node:24-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
LABEL org.opencontainers.image.source=https://github.com/asklog/asklog-lms
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
# The SQL migrations the `migrate` init container applies (dist/db/migrate.js).
COPY --from=build /out/drizzle ./drizzle
USER node
EXPOSE 8080
CMD ["node", "dist/server.js"]
