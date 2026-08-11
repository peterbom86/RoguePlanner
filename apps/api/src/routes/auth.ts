import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { auth } from '../auth.ts';
import { env } from '../env.ts';

/** Headers Fastify must set itself rather than copy from the upstream response. */
const skippedResponseHeaders = new Set(['set-cookie', 'content-length', 'transfer-encoding']);

function toWebHeaders(nodeHeaders: FastifyRequest['headers']): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(nodeHeaders)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const entry of value) headers.append(key, entry);
    } else {
      headers.append(key, String(value));
    }
  }
  return headers;
}

/**
 * Mounts Better Auth's own request handler under `/api/auth`.
 *
 * Better Auth speaks the Web Request/Response API, so this plugin translates in
 * both directions. Two details matter:
 *
 * - The body is passed through as an unparsed string. Better Auth parses it
 *   itself, and re-serialising a Fastify-parsed object would corrupt the
 *   form-encoded bodies that some OAuth callbacks use.
 * - Set-Cookie is copied via `getSetCookie()`. A sign-in response can carry
 *   several cookies, and folding them into one comma-joined header — which the
 *   generic iteration does — silently breaks the session.
 */
export const authRoutes: FastifyPluginAsync = async (app) => {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'string' }, (_request, body, done) => {
    done(null, body);
  });

  const handle = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const url = new URL(request.url, env.APP_BASE_URL);

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const response = await auth.handler(
      new Request(url, {
        method: request.method,
        headers: toWebHeaders(request.headers),
        ...(hasBody && typeof request.body === 'string' && request.body.length > 0
          ? { body: request.body }
          : {}),
      }),
    );

    reply.code(response.status);

    for (const cookie of response.headers.getSetCookie()) {
      reply.header('set-cookie', cookie);
    }
    response.headers.forEach((value, key) => {
      if (skippedResponseHeaders.has(key.toLowerCase())) return;
      reply.header(key, value);
    });

    const body = response.body ? Buffer.from(await response.arrayBuffer()) : null;
    await reply.send(body);
  };

  app.all('/', handle);
  app.all('/*', handle);
};
