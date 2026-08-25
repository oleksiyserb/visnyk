#!/bin/sh
# Migrations run before the server does, in the same container, so a deploy is one
# command and cannot start a build against a schema it does not have.
set -e

echo "visnyk: applying migrations"
node dist/db/migrate.js drizzle

echo "visnyk: starting"
exec node dist/main.js
