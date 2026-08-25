#!/bin/sh
# Migrations run before the server does, in the same container, so a deploy is one
# command and cannot start a build against a schema it does not have.
set -e

# nginx serves the console from a volume rather than from this image, so the bundle is
# copied out on every boot: skipping it would serve the previous deploy's console.
if [ -d /srv/visnyk-admin ]; then
  echo "visnyk: publishing the console"
  rm -rf /srv/visnyk-admin/* /srv/visnyk-admin/.[!.]* 2>/dev/null || true
  cp -R /app/admin/. /srv/visnyk-admin/
fi

echo "visnyk: applying migrations"
node dist/db/migrate.js drizzle

echo "visnyk: starting"
exec node dist/main.js
