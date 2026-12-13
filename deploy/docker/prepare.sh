#!/bin/sh
set -eu
# Only the migration job writes the shared dependency volume.
hash=$(cat package-lock.json packages/database/prisma/schema.prisma | sha256sum)
if [ "$(cat node_modules/.wendao-version 2>/dev/null || true)" != "$hash" ]; then
  npm ci --no-audit --no-fund
  npm run generate
  printf '%s' "$hash" > node_modules/.wendao-version
fi
npm run migrate
