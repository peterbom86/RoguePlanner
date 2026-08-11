import 'dotenv/config';
import { z } from 'zod';

/**
 * Turns the usual env-var spellings of a boolean into a real one.
 */
const booleanish = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((value) => value === 'true' || value === '1' || value === 'yes');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  /**
   * Public origin the app is served from, e.g. https://rogueplanner.dk. OAuth
   * redirects and push notification links are built from this, and the web app
   * is served from the same origin so the session cookie needs no cross-site
   * relaxation.
   */
  APP_BASE_URL: z.string().min(1).default('http://localhost:3000'),

  BETTER_AUTH_SECRET: z.string().min(16, 'BETTER_AUTH_SECRET must be at least 16 characters'),

  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  FACEBOOK_CLIENT_ID: z.string().min(1).optional(),
  FACEBOOK_CLIENT_SECRET: z.string().min(1).optional(),

  /** Generate with `pnpm vapid:generate`. */
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  /** Contact address the push service can reach you on, as a mailto: URL. */
  VAPID_SUBJECT: z.string().min(1).default('mailto:admin@example.com'),

  CLUB_TIMEZONE: z.string().default('Europe/Copenhagen'),

  /** Arrival slot grid, as minutes since midnight. */
  SLOT_START_MINUTES: z.coerce.number().int().min(0).max(1439).default(16 * 60),
  SLOT_END_MINUTES: z.coerce.number().int().min(0).max(1439).default(20 * 60),
  SLOT_STEP_MINUTES: z.coerce.number().int().min(5).max(180).default(30),

  /** Tuesday wall-clock hour at which answers close and matching runs. */
  RESPOND_DEADLINE_HOUR: z.coerce.number().int().min(0).max(23).default(20),

  /** Matching engine tuning. Defaults mirror the engine's own defaults. */
  MATCHING_TIME_WEIGHT: z.coerce.number().default(1),
  MATCHING_HISTORY_WEIGHT: z.coerce.number().default(1),
  MATCHING_BYE_WEIGHT: z.coerce.number().default(1),
  MATCHING_HARD_MAX_TIME_DIFF: z.coerce.number().int().min(0).default(60),
  MATCHING_HISTORY_HALF_LIFE_WEEKS: z.coerce.number().min(0.1).default(8),
  /** How far back match history is considered when scoring familiarity. */
  MATCHING_HISTORY_LOOKBACK_WEEKS: z.coerce.number().min(1).default(52),

  /** Serve the built PWA from this process, on the same origin as the API. */
  SERVE_WEB: booleanish.default(false),
  /** Path to the web build output, relative to the API working directory. */
  WEB_DIST_PATH: z.string().default('../web/dist'),

  /** Disable the pg-boss scheduler, e.g. when running a second API replica. */
  DISABLE_SCHEDULER: booleanish.default(false),

  /**
   * Comma-separated email addresses allowed to reach the admin endpoints
   * (trigger matching early, re-run a week). Empty means nobody can.
   */
  ADMIN_EMAILS: z.string().default(''),

  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});

export type Env = z.infer<typeof schema>;

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }

  const value = parsed.data;
  if (value.SLOT_END_MINUTES < value.SLOT_START_MINUTES) {
    throw new Error('SLOT_END_MINUTES must not precede SLOT_START_MINUTES');
  }
  return value;
}

export const env = load();

/** Whether Google sign-in is configured. */
export const googleEnabled = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
/** Whether Facebook sign-in is configured. */
export const facebookEnabled = Boolean(env.FACEBOOK_CLIENT_ID && env.FACEBOOK_CLIENT_SECRET);
/** Whether push notifications can be sent. Without VAPID keys they cannot. */
export const pushEnabled = Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);

/** Lower-cased admin addresses, for comparison against the session user. */
export const adminEmails = new Set(
  env.ADMIN_EMAILS.split(',')
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.length > 0),
);

export const slotConfig = {
  startMinutes: env.SLOT_START_MINUTES,
  endMinutes: env.SLOT_END_MINUTES,
  stepMinutes: env.SLOT_STEP_MINUTES,
};
