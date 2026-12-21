# use the official Bun image
# see all versions at https://hub.docker.com/r/oven/bun/tags
FROM node:24-trixie AS base
WORKDIR /usr/src/app

# install dependencies into temp directory
# this will cache them and speed up future builds
FROM base AS install
RUN corepack enable
RUN mkdir -p /temp/dev
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml /temp/dev/
COPY patches /temp/dev/patches
RUN cd /temp/dev && pnpm install --frozen-lockfile --ignore-scripts

# install with --production (exclude devDependencies)
RUN mkdir -p /temp/prod
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml /temp/prod/
COPY patches /temp/prod/patches
RUN cd /temp/prod && pnpm install --frozen-lockfile --production --ignore-scripts

# copy node_modules from temp directory
# then copy all (non-ignored) project files into the image
# Pinned: SSR builds run in worker threads (server/buildWorker.ts), and Bun's
# worker support is still marked experimental, so upgrade deliberately and
# re-check that a terminated worker releases its memory.
FROM oven/bun:1.4.3 AS runtime
WORKDIR /usr/src/app

FROM runtime AS prerelease
COPY ./server /temp/build/server
# Bundle the shared registry schema, permissions, listings and branding modules.
COPY ./packages/seed-bible/seed-bible /temp/build/packages/seed-bible/seed-bible
COPY package.json .

# [optional] tests & build
ENV NODE_ENV=production

# ssrWorker.ts is a second entry point: each SSR build runs in a worker
# thread started from it (see server/buildWorker.ts).
# sharp (app icons made from brandings' logos) loads a native library, so it
# stays in node_modules rather than being bundled.
RUN --mount=type=bind,from=install,source=/temp/dev/node_modules,target=/temp/build/node_modules \
    bun build --target=bun --external sharp --outdir=server/dist /temp/build/server/index.ts /temp/build/server/ssrWorker.ts

# copy production dependencies and source code into final image
FROM runtime AS release
ENV NODE_ENV=production

COPY --from=install /temp/prod/node_modules node_modules
COPY --from=prerelease /usr/src/app/server/dist server/dist
COPY --from=prerelease /usr/src/app/package.json .
COPY packages/seed-bible/seed-bible/registry/artwork packages/seed-bible/seed-bible/registry/artwork

# run the app
USER bun
EXPOSE 3002/tcp
# Production takes its settings from the real environment only, never from a
# stray .env file.
ENTRYPOINT [ "bun", "--no-env-file", "run", "server/dist/index.js" ]