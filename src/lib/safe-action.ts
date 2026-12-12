import 'server-only';
import { checkBotId } from 'botid/server';
import { createSafeActionClient } from 'next-safe-action';
import { z } from 'zod';
import { getAdminUser, getSessionUser } from '@/lib/auth/session';
import { appError, type AppError, type AppErrorCode } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { rateLimit, type LimitKey } from '@/lib/rate-limit';

export type ActionMeta = { name: string; limit: LimitKey; botCheck?: boolean };

class ActionAbort extends Error {
  constructor(readonly code: AppErrorCode) {
    super(code);
  }
}

const base = createSafeActionClient({
  defineMetadataSchema: () =>
    z.object({ name: z.string(), limit: z.custom<LimitKey>(), botCheck: z.boolean().optional() }),
  handleServerError(error, utils): AppError {
    if (error instanceof ActionAbort) return appError(error.code);
    logger.error('action.failed', { action: utils.metadata?.name ?? 'unknown', cause: error });
    return appError('INTERNAL');
  },
});

async function guard(metadata: ActionMeta, userId: string): Promise<void> {
  const limited = await rateLimit(metadata.limit, userId);
  if (!limited.ok) throw new ActionAbort('RATE_LIMITED');
  if (metadata.botCheck) {
    const verdict = await checkBotId();
    if (verdict.isBot) {
      logger.warn('bot.detected', { action: metadata.name, userId });
      throw new ActionAbort('BOT_DETECTED');
    }
  }
}

export const authedAction = base.use(async ({ next, metadata }) => {
  const user = await getSessionUser();
  if (!user) throw new ActionAbort('UNAUTHENTICATED');
  await guard(metadata, user.userId);
  return next({ ctx: { user } });
});

export const adminAction = base.use(async ({ next, metadata }) => {
  const user = await getAdminUser();
  if (!user) {
    logger.warn('authz.denied', { action: metadata.name });
    throw new ActionAbort('NOT_FOUND');
  }
  await guard(metadata, user.userId);
  return next({ ctx: { user } });
});
