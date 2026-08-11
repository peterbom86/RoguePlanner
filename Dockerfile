# Single image that serves both the API and the built web app on one origin.
#
# One process, not serverless: the scheduler has to stay alive to fire the Monday
# and Tuesday jobs.
FROM node:22-alpine

# Prisma's engines and pg need these on Alpine.
RUN apk add --no-cache libc6-compat openssl

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable

WORKDIR /app

# Manifests first, so a source-only change reuses the dependency layer.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
COPY packages/matching/package.json ./packages/matching/
COPY packages/shared/package.json ./packages/shared/

RUN pnpm install --frozen-lockfile

COPY . .

# The Prisma client is generated code, not committed — it has to be produced
# before anything can import it.
RUN pnpm --filter @rogueplanner/api db:generate

# The service worker and the precache manifest are produced here.
RUN pnpm --filter @rogueplanner/web build

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
# Serve the built PWA from this process, so the session cookie stays
# first-party and the service worker can call the API with credentials.
ENV SERVE_WEB=true

EXPOSE 3000

# /api/health touches the database, so it is a real readiness signal.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

ENTRYPOINT ["docker-entrypoint.sh"]
