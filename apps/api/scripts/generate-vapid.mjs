#!/usr/bin/env node
/**
 * Prints a fresh VAPID key pair for web push.
 *
 * The keys identify your server to the browsers' push services. Generate them
 * once, keep the private key secret, and expose the public key to the client —
 * changing them later invalidates every existing subscription, so all your
 * users would silently stop receiving notifications until they re-subscribe.
 */
import webpush from 'web-push';

const { publicKey, privateKey } = webpush.generateVAPIDKeys();

process.stdout.write(
  [
    '# Add these to apps/api/.env',
    `VAPID_PUBLIC_KEY="${publicKey}"`,
    `VAPID_PRIVATE_KEY="${privateKey}"`,
    '',
    '# The web app reads the public key from GET /api/config at runtime, so it',
    '# needs no build-time configuration of its own.',
    '',
  ].join('\n'),
);
