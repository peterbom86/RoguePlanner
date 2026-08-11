import { z } from 'zod';

export const gameDayStatuses = ['open', 'locked', 'matched', 'cancelled'] as const;
export type GameDayStatus = (typeof gameDayStatuses)[number];

/**
 * A player's answer to the Monday invitation. `arrivalSlot` is only meaningful
 * when attending, and is mandatory in that case — a "yes" without a time cannot
 * be matched.
 */
export const signupInputSchema = z
  .object({
    attending: z.boolean(),
    arrivalSlot: z.number().int().min(0).max(1439).nullable().default(null),
  })
  .refine((value) => !value.attending || value.arrivalSlot !== null, {
    message: 'arrivalSlot is required when attending',
    path: ['arrivalSlot'],
  });

export type SignupInput = z.infer<typeof signupInputSchema>;

/** Shape produced by the browser's `PushSubscription.toJSON()`. */
export const pushSubscriptionInputSchema = z.object({
  endpoint: z.string().min(1).max(2048),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({
    p256dh: z.string().min(1).max(255),
    auth: z.string().min(1).max(255),
  }),
});

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionInputSchema>;

export const unsubscribeInputSchema = z.object({
  endpoint: z.string().min(1).max(2048),
});

/** Admin: force a game day through matching ahead of the schedule. */
export const runMatchingInputSchema = z.object({
  gameDayId: z.string().min(1),
  /** Re-run even if the day is already matched, replacing existing pairs. */
  force: z.boolean().default(false),
});

export const gameDayParamsSchema = z.object({
  gameDayId: z.string().min(1),
});

export const historyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
