import { createAuthClient } from 'better-auth/react';

/**
 * The web app and the API share an origin, so the client needs no explicit
 * base URL — it resolves against wherever the page is served from. That holds in
 * development too, where Vite proxies /api through to the API process.
 */
export const authClient = createAuthClient({
  basePath: '/api/auth',
});

export type Provider = 'google' | 'facebook';

/**
 * Starts an OAuth sign-in. The browser leaves the page and comes back to
 * `callbackURL` once the provider is done.
 */
export async function signInWith(provider: Provider): Promise<void> {
  await authClient.signIn.social({
    provider,
    callbackURL: '/',
  });
}

export async function signOut(): Promise<void> {
  await authClient.signOut();
}
