import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { authBasePath } from './auth.ts';
import { env } from './env.ts';
import { logger } from './lib/logger.ts';
import { apiRoutes } from './routes/api.ts';
import { authRoutes } from './routes/auth.ts';

// The return type is inferred rather than annotated as FastifyInstance: passing
// a concrete pino instance narrows Fastify's logger generic, and the default
// FastifyInstance alias no longer matches.
export async function buildServer() {
  const app = Fastify({
    loggerInstance: logger,
    // Behind a reverse proxy (Fly, Railway, nginx) the real scheme and client
    // address arrive in X-Forwarded-*; without this, redirect URLs would come
    // back as http:// and break the OAuth flow.
    trustProxy: true,
    bodyLimit: 1024 * 512,
  });

  await app.register(authRoutes, { prefix: authBasePath });
  await app.register(apiRoutes, { prefix: '/api' });

  if (env.SERVE_WEB) {
    const root = resolve(process.cwd(), env.WEB_DIST_PATH);
    if (!existsSync(root)) {
      throw new Error(
        `SERVE_WEB is on but the web build is missing at ${root}. Run "pnpm --filter @rogueplanner/web build" first.`,
      );
    }

    await app.register(fastifyStatic, { root, wildcard: false });

    /**
     * Single-page app fallback: a client-side route has no file behind it, so
     * unknown paths return index.html and let the app render.
     *
     * Only genuine navigations get that treatment. A missing script or
     * stylesheet must 404 rather than receive index.html — handing HTML to a
     * module request produces a baffling MIME-type error instead of an obvious
     * missing-asset one.
     */
    app.setNotFoundHandler(async (request, reply) => {
      const accept = request.headers.accept ?? '';
      const looksLikeAsset = /\.[a-z0-9]+$/i.test(new URL(request.url, 'http://x').pathname);

      if (request.url.startsWith('/api/') || looksLikeAsset || !accept.includes('text/html')) {
        return reply.code(404).send({ error: 'not_found' });
      }
      return reply.sendFile('index.html');
    });

    logger.info({ root }, 'serving web app from the API origin');
  }

  return app;
}
