import {
  buildSlots,
  gameDayParamsSchema,
  historyQuerySchema,
  pushSubscriptionInputSchema,
  runMatchingInputSchema,
  signupInputSchema,
  unsubscribeInputSchema,
  type HistoryEntryDto,
  type MeDto,
  type OpponentTallyDto,
} from '@rogueplanner/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { z } from 'zod';
import { enabledProviders } from '../auth.ts';
import { prisma } from '../db.ts';
import { env, pushEnabled, slotConfig } from '../env.ts';
import { toLocalDate } from '../lib/dates.ts';
import { requireAdmin, requireUser } from '../lib/http.ts';
import { logger } from '../lib/logger.ts';
import { matchGameDayNow } from '../jobs/lockAndMatch.ts';
import { runWeeklyInvite } from '../jobs/weeklyInvite.ts';
import {
  buildGameDayDto,
  currentGameDayId,
  InvalidSlotError,
  saveSignup,
  SignupClosedError,
} from '../services/gameday.ts';
import { publicVapidKey } from '../services/push.ts';

/** Turns a zod failure into a 400 payload the client can actually act on. */
function validationError(error: z.ZodError): { error: string; issues: string[] } {
  return {
    error: 'validation_failed',
    issues: error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
    ),
  };
}

export const apiRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', async () => {
    // Touch the database so this is a real readiness signal, not just "the
    // process is up".
    await prisma.$queryRaw`SELECT 1`;
    return { status: 'ok' };
  });

  /**
   * Everything the client needs before anyone has signed in: which sign-in
   * buttons to show, the push key, and the slot grid.
   */
  app.get('/config', async () => ({
    providers: enabledProviders(),
    vapidPublicKey: publicVapidKey(),
    pushConfigured: pushEnabled,
    slots: buildSlots(slotConfig),
    timezone: env.CLUB_TIMEZONE,
  }));

  app.get('/me', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const record = await prisma.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        createdAt: true,
        _count: { select: { pushSubscriptions: true } },
      },
    });
    if (!record) return reply.code(404).send({ error: 'user_not_found' });

    const dto: MeDto = {
      id: record.id,
      name: record.name,
      email: record.email,
      image: record.image,
      pushEnabled: record._count.pushSubscriptions > 0,
      createdAt: record.createdAt.toISOString(),
    };
    return dto;
  });

  /** The week the app should show right now. */
  app.get('/game-day/current', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const gameDayId = await currentGameDayId(new Date());
    if (!gameDayId) {
      // Before the first Monday job has ever run there is genuinely nothing to
      // show; the client renders a waiting state rather than an error.
      return reply.send({ gameDay: null });
    }

    const dto = await buildGameDayDto(gameDayId, user.id);
    return reply.send({ gameDay: dto });
  });

  app.get('/game-day/:gameDayId', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const params = gameDayParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send(validationError(params.error));

    const dto = await buildGameDayDto(params.data.gameDayId, user.id);
    if (!dto) return reply.code(404).send({ error: 'game_day_not_found' });
    return reply.send({ gameDay: dto });
  });

  /**
   * Records an answer. Also the endpoint the service worker calls when someone
   * taps "Nej" straight from the notification.
   */
  app.post('/game-day/:gameDayId/signup', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const params = gameDayParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send(validationError(params.error));

    const body = signupInputSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send(validationError(body.error));

    const source = request.headers['x-rogueplanner-source'] === 'notification'
      ? 'notification'
      : 'app';

    try {
      await saveSignup(params.data.gameDayId, user.id, body.data, source);
    } catch (error) {
      if (error instanceof SignupClosedError) {
        return reply.code(409).send({ error: 'signup_closed', message: error.message });
      }
      if (error instanceof InvalidSlotError) {
        return reply.code(400).send({ error: 'invalid_slot', message: error.message });
      }
      throw error;
    }

    const dto = await buildGameDayDto(params.data.gameDayId, user.id);
    return reply.send({ gameDay: dto });
  });

  /** Past weeks: who the player faced, and when they sat out. */
  app.get('/history', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const query = historyQuerySchema.safeParse(request.query);
    if (!query.success) return reply.code(400).send(validationError(query.error));
    const { limit } = query.data;

    const [matches, byes] = await Promise.all([
      prisma.match.findMany({
        where: { OR: [{ playerAId: user.id }, { playerBId: user.id }] },
        include: {
          gameDay: { select: { id: true, playDate: true } },
          playerA: { select: { id: true, name: true, image: true } },
          playerB: { select: { id: true, name: true, image: true } },
        },
        orderBy: { gameDay: { playDate: 'desc' } },
        take: limit,
      }),
      prisma.bye.findMany({
        where: { userId: user.id },
        include: { gameDay: { select: { id: true, playDate: true } } },
        orderBy: { gameDay: { playDate: 'desc' } },
        take: limit,
      }),
    ]);

    const entries: HistoryEntryDto[] = [
      ...matches.map((match) => ({
        gameDayId: match.gameDay.id,
        playDate: toLocalDate(match.gameDay.playDate),
        opponent: match.playerAId === user.id ? match.playerB : match.playerA,
        bye: false,
        scheduledSlot: match.scheduledSlot,
      })),
      ...byes.map((bye) => ({
        gameDayId: bye.gameDay.id,
        playDate: toLocalDate(bye.gameDay.playDate),
        opponent: null,
        bye: true,
        scheduledSlot: null,
      })),
    ]
      .sort((left, right) => right.playDate.localeCompare(left.playDate))
      .slice(0, limit);

    return reply.send({ history: entries });
  });

  /** How often the player has met each opponent — the mixing, made visible. */
  app.get('/opponents', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const stats = await prisma.pairStat.findMany({
      where: { OR: [{ playerAId: user.id }, { playerBId: user.id }] },
      include: {
        playerA: { select: { id: true, name: true, image: true } },
        playerB: { select: { id: true, name: true, image: true } },
      },
      orderBy: { timesPlayed: 'desc' },
    });

    const tallies: OpponentTallyDto[] = stats.map((stat) => ({
      opponent: stat.playerAId === user.id ? stat.playerB : stat.playerA,
      timesPlayed: stat.timesPlayed,
      lastPlayedOn: stat.lastPlayedOn ? toLocalDate(stat.lastPlayedOn) : null,
    }));

    return reply.send({ opponents: tallies });
  });

  app.post('/push/subscribe', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const body = pushSubscriptionInputSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send(validationError(body.error));

    const { endpoint, keys } = body.data;
    const userAgent = request.headers['user-agent'] ?? null;

    // Endpoint is unique globally: the same browser re-subscribing, or a device
    // handed to a different person, must move rather than duplicate.
    await prisma.pushSubscription.upsert({
      where: { endpoint },
      create: {
        userId: user.id,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        userAgent,
      },
      update: {
        userId: user.id,
        p256dh: keys.p256dh,
        auth: keys.auth,
        userAgent,
        failureCount: 0,
      },
    });

    return reply.send({ ok: true });
  });

  app.post('/push/unsubscribe', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const body = unsubscribeInputSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send(validationError(body.error));

    await prisma.pushSubscription.deleteMany({
      where: { endpoint: body.data.endpoint, userId: user.id },
    });

    return reply.send({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Admin
  // -------------------------------------------------------------------------

  /** Send this week's invitation now, without waiting for Monday. */
  app.post('/admin/run-invite', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const report = await runWeeklyInvite();
    logger.info({ admin: admin.email, ...report }, 'weekly invite triggered manually');
    return reply.send({ ok: true, report });
  });

  /** Run matching for a game day now. `force` replaces an existing result. */
  app.post('/admin/run-matching', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const body = runMatchingInputSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send(validationError(body.error));

    try {
      const result = await matchGameDayNow(body.data.gameDayId, body.data.force);
      logger.warn(
        { admin: admin.email, gameDayId: body.data.gameDayId, force: body.data.force, ...result },
        'matching triggered manually',
      );
      return reply.send({ ok: true, ...result });
    } catch (error) {
      logger.error({ err: error, gameDayId: body.data.gameDayId }, 'manual matching failed');
      return reply.code(400).send({
        error: 'matching_failed',
        message: error instanceof Error ? error.message : 'unknown error',
      });
    }
  });
};
