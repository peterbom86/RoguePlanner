import type { PushPayload } from '@rogueplanner/shared';
import webpush, { WebPushError } from 'web-push';
import { prisma } from '../db.ts';
import { env, pushEnabled } from '../env.ts';
import { logger } from '../lib/logger.ts';

let configured = false;

function configure(): boolean {
  if (!pushEnabled || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return false;
  if (!configured) {
    webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    configured = true;
  }
  return true;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

export interface DeliveryReport {
  delivered: number;
  failed: number;
  /** True when the notification had already been sent and was skipped. */
  skipped: boolean;
}

/**
 * Sends a payload to every device a user has registered.
 *
 * `dedupeKey` makes this safe to call more than once. The log row is claimed
 * *before* anything is sent, so a job that crashes mid-send and gets retried
 * will not notify the same person twice — at the cost of possibly not
 * delivering at all if the crash lands in that window. For a weekly
 * invitation, a missed notification is a far smaller problem than a duplicate
 * one, and the app screen still shows the truth either way.
 */
export async function sendToUser(
  userId: string,
  payload: PushPayload,
  dedupeKey: string,
  gameDayId: string | null,
): Promise<DeliveryReport> {
  let logId: string;
  try {
    const log = await prisma.notificationLog.create({
      data: { userId, gameDayId, type: payload.type, dedupeKey },
      select: { id: true },
    });
    logId = log.id;
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { delivered: 0, failed: 0, skipped: true };
    }
    throw error;
  }

  if (!configure()) {
    logger.warn({ userId, type: payload.type }, 'push not configured — VAPID keys missing');
    return { delivered: 0, failed: 0, skipped: false };
  }

  const subscriptions = await prisma.pushSubscription.findMany({ where: { userId } });
  if (subscriptions.length === 0) {
    return { delivered: 0, failed: 0, skipped: false };
  }

  const body = JSON.stringify(payload);
  let delivered = 0;
  let failed = 0;
  const expired: string[] = [];

  await Promise.all(
    subscriptions.map(async (subscription) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth },
          },
          body,
          { TTL: 60 * 60 * 20 },
        );
        delivered += 1;
        await prisma.pushSubscription.update({
          where: { id: subscription.id },
          data: { lastSuccessAt: new Date(), failureCount: 0 },
        });
      } catch (error) {
        failed += 1;
        const status = error instanceof WebPushError ? error.statusCode : undefined;

        // 404/410 mean the browser threw the subscription away — the endpoint
        // will never work again, so stop keeping it around.
        if (status === 404 || status === 410) {
          expired.push(subscription.id);
          return;
        }

        logger.warn(
          { userId, subscriptionId: subscription.id, status },
          'push delivery failed',
        );
        await prisma.pushSubscription.update({
          where: { id: subscription.id },
          data: { failureCount: { increment: 1 } },
        });
      }
    }),
  );

  if (expired.length > 0) {
    await prisma.pushSubscription.deleteMany({ where: { id: { in: expired } } });
    logger.info({ userId, count: expired.length }, 'pruned expired push subscriptions');
  }

  await prisma.notificationLog.update({
    where: { id: logId },
    data: { delivered, failed },
  });

  return { delivered, failed, skipped: false };
}

export interface FanOutReport {
  recipients: number;
  delivered: number;
  failed: number;
  skipped: number;
}

/**
 * Sends the same notification to many users, building each one's payload and
 * dedupe key from their id. Failures for one recipient never stop the rest.
 */
export async function sendToUsers(
  userIds: string[],
  build: (userId: string) => { payload: PushPayload; dedupeKey: string; gameDayId: string | null },
): Promise<FanOutReport> {
  const report: FanOutReport = { recipients: 0, delivered: 0, failed: 0, skipped: 0 };

  for (const userId of userIds) {
    try {
      const { payload, dedupeKey, gameDayId } = build(userId);
      const result = await sendToUser(userId, payload, dedupeKey, gameDayId);
      report.recipients += 1;
      report.delivered += result.delivered;
      report.failed += result.failed;
      if (result.skipped) report.skipped += 1;
    } catch (error) {
      report.failed += 1;
      logger.error({ err: error, userId }, 'failed to send notification');
    }
  }

  return report;
}

/** The public VAPID key the browser needs in order to subscribe. */
export function publicVapidKey(): string | null {
  return env.VAPID_PUBLIC_KEY ?? null;
}
