#!/bin/sh
# The first certificate, once, before `docker compose up`.
#
# nginx will not start without one -- the 443 block names the file -- and until nginx is
# up there is nothing to answer the ACME challenge on port 80. certbot's standalone mode
# breaks that circle by bringing its own listener. The compose `certbot` service only
# renews, which needs a certificate to already exist.
#
#   deploy/init-tls.sh admin@example.com [--staging]
#
# --staging issues an untrusted certificate from Let's Encrypt's test endpoint. Use it to
# rehearse: the real endpoint allows five failures per hostname per hour.
set -e

cd "$(dirname "$0")/.."

EMAIL="$1"
[ -n "$EMAIL" ] || { echo "usage: $0 <email> [--staging]" >&2; exit 2; }
shift

[ -f .env ] || { echo "no .env beside docker-compose.yml" >&2; exit 1; }
VISNYK_HOST=$(grep -E '^VISNYK_HOST=' .env | cut -d= -f2- | tr -d '"'"'"'')
[ -n "$VISNYK_HOST" ] || { echo "VISNYK_HOST is not set in .env" >&2; exit 1; }

if docker compose run --rm --entrypoint sh certbot \
     -c "[ -f /etc/letsencrypt/live/$VISNYK_HOST/fullchain.pem ]" 2>/dev/null; then
  echo "a certificate for $VISNYK_HOST already exists; renewal is the compose service's job"
  exit 0
fi

# Port 80 must be free and must be reachable from the internet as $VISNYK_HOST.
docker compose down 2>/dev/null || true

echo "requesting a certificate for $VISNYK_HOST"
docker compose run --rm -p 80:80 --entrypoint certbot certbot \
  certonly --standalone \
  --non-interactive --agree-tos --email "$EMAIL" \
  -d "$VISNYK_HOST" "$@"

echo
echo "done. now: docker compose up -d"
