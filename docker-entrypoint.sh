#!/bin/sh
# Applies any pending migrations, then starts the server.
#
# Running migrations at boot is safe even with several replicas: Prisma takes an
# advisory lock, so the second container waits rather than racing.
set -e

cd /app/apps/api

echo "applying database migrations…"
pnpm exec prisma migrate deploy

echo "starting api…"
exec pnpm start
