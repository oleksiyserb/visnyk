#!/bin/sh
# What a deploy does on the server. Kept here rather than inside the workflow's ssh
# command so it can be read, and run by hand when something needs doing without CI.
#
#   VISNYK_IMAGE=ghcr.io/<owner>/visnyk-api VISNYK_IMAGE_TAG=v1.0.0 deploy/remote-update.sh
#
# Both come from the workflow, which reads them off the repository it is running in. By
# hand, both fall back to what .env says and then to the last thing deployed.
set -e

cd "$(dirname "$0")/.."

echo "visnyk: pulling ${VISNYK_IMAGE:-visnyk-api}:${VISNYK_IMAGE_TAG:-latest}"
docker compose pull api
docker compose up -d

# The image's own healthcheck is the authority: /health/ is deliberately not proxied, so
# there is nothing to ask from outside. See apps/api/src/ops/routed-by-nginx.test.ts.
echo "visnyk: waiting for the api to report healthy"
attempt=0
while [ "$attempt" -lt 24 ]; do
  state=$(docker compose ps --format '{{.Health}}' api 2>/dev/null || true)
  if [ "$state" = "healthy" ]; then
    echo "visnyk: healthy"
    docker image prune -f >/dev/null
    exit 0
  fi
  attempt=$((attempt + 1))
  sleep 5
done

echo "visnyk: the api never became healthy (last state: ${state:-unknown})" >&2
docker compose logs --tail 40 api >&2
exit 1
