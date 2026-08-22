#!/usr/bin/env bash
#
# Snapshots a Visnyk instance.  Usage: deploy/backup.sh [destination-dir]
#
# ORDER MATTERS, and it is the opposite of the instinctive one.
#
# Publishing writes the artifact file first and inserts its database row second
# (see publish.service.ts).  So:
#
#   database first, then files  -> a release published mid-backup leaves a file
#                                  nothing references.  Untidy, harmless.
#   files first, then database  -> that release leaves a row pointing at bytes the
#                                  backup never captured.  The restore looks fine
#                                  and fails the first time somebody downloads.
#
# Copying the big slow thing first feels right and is wrong.

set -euo pipefail

DEST="${1:-./backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${DEST}/visnyk-${STAMP}"
COMPOSE="${COMPOSE:-docker compose}"

mkdir -p "${OUT}"
echo "→ ${OUT}"

# 1. Database.
echo "  database…"
${COMPOSE} exec -T postgres pg_dump -U visnyk --format=custom visnyk > "${OUT}/visnyk.dump"

# 2. Artifacts.  `incoming/` holds half-finished uploads and is deliberately skipped.
echo "  artifacts…"
${COMPOSE} exec -T api tar -C /var/lib/visnyk/storage --exclude=./incoming -cf - . \
  | gzip > "${OUT}/artifacts.tar.gz"

# 3. What this snapshot is, so a restore can be checked rather than hoped at.
cat > "${OUT}/manifest.txt" <<EOF
taken            ${STAMP}
order            database, then artifacts
database bytes   $(stat -c%s "${OUT}/visnyk.dump")
artifact bytes   $(stat -c%s "${OUT}/artifacts.tar.gz")
artifact rows    $(${COMPOSE} exec -T postgres psql -U visnyk -d visnyk -tAc 'select count(*) from artifacts' | tr -d '\r')
released rows    $(${COMPOSE} exec -T postgres psql -U visnyk -d visnyk -tAc "select count(*) from releases where status='published'" | tr -d '\r')
EOF

cat "${OUT}/manifest.txt"
echo
echo "Restore with: deploy/restore.sh ${OUT}"
