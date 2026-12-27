#!/usr/bin/env bash
# Replaces the live database with a backup. Run on the server as the deploy user:
#   infra/restore.sh /tmp/2026-12-27T091700Z.sqlite.gz
# The app is down for a few seconds. The replaced database is kept in the data
# volume, and nothing is replaced if the backup turns out to be damaged.
set -euo pipefail

file=${1:?Usage: infra/restore.sh <backup.sqlite.gz>}
file=$(realpath "$file")
[ -r "$file" ] || { echo "Can't read $file" >&2; exit 1; }
cd "$(dirname "$0")/.."

echo "This replaces ALL current life-kit data with $(basename "$file")."
read -r -p "Type 'restore' to continue: " answer
[ "$answer" = "restore" ] || { echo "Cancelled."; exit 1; }

# Whatever happens next, bring the app back up.
trap 'docker compose up -d backend' EXIT
docker compose stop backend
docker compose run --rm -T --no-deps backend node apps/backend/dist/restore.js < "$file"
