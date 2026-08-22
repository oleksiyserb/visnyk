#!/usr/bin/env bash
#
# Restores a snapshot taken by backup.sh.  Usage: deploy/restore.sh <snapshot-dir>
#
# Destructive: it drops the current database.  It refuses to run unless you say so.

set -euo pipefail

SRC="${1:?usage: deploy/restore.sh <snapshot-dir>}"
COMPOSE="${COMPOSE:-docker compose}"

[ -f "${SRC}/visnyk.dump" ]      || { echo "no visnyk.dump in ${SRC}" >&2; exit 1; }
[ -f "${SRC}/artifacts.tar.gz" ] || { echo "no artifacts.tar.gz in ${SRC}" >&2; exit 1; }

cat "${SRC}/manifest.txt" 2>/dev/null || true
echo
read -r -p "This replaces the current database and artifacts. Type RESTORE to go on: " CONFIRM
[ "${CONFIRM}" = "RESTORE" ] || { echo "aborted"; exit 1; }

# Nothing may write while we swap the two halves out from under it.
echo "→ stopping api"
${COMPOSE} stop api

echo "→ database"
${COMPOSE} exec -T postgres dropdb -U visnyk --if-exists visnyk
${COMPOSE} exec -T postgres createdb -U visnyk visnyk
${COMPOSE} exec -T postgres pg_restore -U visnyk -d visnyk --no-owner < "${SRC}/visnyk.dump"

echo "→ artifacts"
${COMPOSE} run --rm -T --entrypoint sh api -c \
  'rm -rf /var/lib/visnyk/storage/* && tar -C /var/lib/visnyk/storage -xzf -' < "${SRC}/artifacts.tar.gz"

echo "→ starting api"
${COMPOSE} start api

echo "→ checking the two halves agree"
${COMPOSE} exec -T api node dist/ops/verify-storage.js
