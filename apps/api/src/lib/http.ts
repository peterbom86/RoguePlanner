import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { auth } from '../auth.ts';
import { adminEmails } from '../env.ts';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  image: string | null;
}

/**
 * Resolves the signed-in user, or answers 401 and returns null.
 *
 * Callers must return immediately on null — the reply has already been sent.
 */
export async function requireUser(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<SessionUser | null> {
  const session = await auth.api.getSession({
    headers: fromNodeHeaders(request.raw.headers),
  });

  if (!session?.user) {
    await reply.code(401).send({ error: 'unauthorized' });
    return null;
  }

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    image: session.user.image ?? null,
  };
}

/** As `requireUser`, but also checks the address against ADMIN_EMAILS. */
export async function requireAdmin(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<SessionUser | null> {
  const user = await requireUser(request, reply);
  if (!user) return null;

  if (!adminEmails.has(user.email.toLowerCase())) {
    await reply.code(403).send({ error: 'forbidden' });
    return null;
  }

  return user;
}
