#!/bin/sh
set -e
i=0
until pnpm exec prisma migrate deploy; do
  i=$((i + 1))
  if [ "$i" -gt 30 ]; then
    echo "database migrate failed"
    exit 1
  fi
  echo "waiting for database"
  sleep 2
done
node scripts/ensure-admin.js
exec node dist/main.js
