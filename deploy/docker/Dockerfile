# BuildKit bind mounts keep source-only files, npm cache and proxy trust out of the image.
FROM node:24-alpine AS build
WORKDIR /game
RUN --mount=type=bind,target=/src \
    --mount=type=cache,target=/root/.npm \
    --mount=type=secret,id=proxy_ca \
    set -eu; \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    cp -R /src/. .; \
    npm ci --no-fund --no-audit; \
    npm run generate; \
    npm run build; \
    mv apps/web/dist /web; \
    npm prune --omit=dev --offline --no-fund --no-audit; \
    test -f node_modules/.prisma/client/index.js; \
    rm -r apps tests packages/game-core packages/game-config packages/protocol deploy; \
    chmod -R a+rX /web /game

# The one-shot Prisma migration and the backend use the same release.
FROM build AS server
USER node
ENV NODE_ENV=production
CMD ["node","dist/index.mjs"]

FROM nginx:1.28-alpine AS web
COPY deploy/nginx/web.conf /etc/nginx/conf.d/default.conf
COPY --from=build /web /usr/share/nginx/html
