import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { prisma } from './db.ts';
import { env, facebookEnabled, googleEnabled } from './env.ts';

/**
 * Only social sign-in is enabled — there are no passwords in this system at
 * all, which removes a whole class of things to get wrong.
 *
 * Providers are registered conditionally so the app can boot with just one of
 * them configured. That matters in practice: Facebook Login needs App Review
 * before it works for anyone but the developer, so Google usually comes first.
 */
function buildSocialProviders() {
  const providers: {
    google?: { clientId: string; clientSecret: string };
    facebook?: { clientId: string; clientSecret: string };
  } = {};

  if (googleEnabled && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    providers.google = {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    };
  }

  if (facebookEnabled && env.FACEBOOK_CLIENT_ID && env.FACEBOOK_CLIENT_SECRET) {
    providers.facebook = {
      clientId: env.FACEBOOK_CLIENT_ID,
      clientSecret: env.FACEBOOK_CLIENT_SECRET,
    };
  }

  return providers;
}

export const authBasePath = '/api/auth';

export const auth = betterAuth({
  appName: 'RoguePlanner',
  database: prismaAdapter(prisma, { provider: 'postgresql' }),

  /**
   * The public origin, which is also where the web app is served from. Keeping
   * both on one origin means the session cookie stays first-party — no
   * SameSite=None, no CORS preflights, and the service worker can call the API
   * with credentials without special handling.
   */
  baseURL: env.APP_BASE_URL,
  basePath: authBasePath,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: [env.APP_BASE_URL],

  session: {
    // Thirty days, refreshed at most once a day. Long-lived on purpose: being
    // silently signed out means silently stopping to receive invitations.
    expiresIn: 60 * 60 * 24 * 30,
    updateAge: 60 * 60 * 24,
  },

  socialProviders: buildSocialProviders(),
});

export type Auth = typeof auth;

/** The providers a client can actually offer a button for. */
export function enabledProviders(): Array<'google' | 'facebook'> {
  const providers: Array<'google' | 'facebook'> = [];
  if (googleEnabled) providers.push('google');
  if (facebookEnabled) providers.push('facebook');
  return providers;
}
