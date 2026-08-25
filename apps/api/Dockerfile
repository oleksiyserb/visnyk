# The image docker-compose.yml has always referred to. Built from the repository root:
#   docker compose build api
#
# Two stages: the first has the whole workspace and its build tools, the second has only
# what runs. Migrations are applied by the entrypoint, so a deploy is one command.
FROM node:22-alpine AS build

RUN corepack enable
WORKDIR /app

# Manifests first: the dependency layer is then reused whenever only sources change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/admin/package.json apps/admin/
COPY packages/schemas/package.json packages/schemas/
COPY packages/manifest/package.json packages/manifest/
COPY packages/client-sdk/package.json packages/client-sdk/
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN pnpm build

# The workspace links are symlinks into the store, which does not survive a copy, so the
# runtime tree is installed fresh from the same lockfile with the dev dependencies left
# out. --legacy because the workspace does not inject; nothing here needs it to.
RUN pnpm --filter @visnyk/api --prod --legacy deploy /runtime

FROM node:22-alpine AS runtime

RUN apk add --no-cache tini && addgroup -S visnyk && adduser -S -G visnyk visnyk
WORKDIR /app

COPY --from=build /runtime/node_modules node_modules
COPY --from=build /runtime/package.json ./
COPY --from=build /app/apps/api/dist dist
COPY --from=build /app/apps/api/drizzle drizzle
COPY --from=build /app/apps/api/drizzle.config.ts ./
# Served by nginx from a volume, and kept here so an image is enough to deploy from.
COPY --from=build /app/apps/admin/dist admin

RUN mkdir -p /var/lib/visnyk/storage /srv/visnyk-admin \n && chown -R visnyk:visnyk /var/lib/visnyk /srv/visnyk-admin /app
USER visnyk

ENV NODE_ENV=production
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:3000/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

COPY --chown=visnyk:visnyk apps/api/scripts/entrypoint.sh /app/entrypoint.sh
ENTRYPOINT ["/sbin/tini", "--", "/bin/sh", "/app/entrypoint.sh"]
