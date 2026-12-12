'use server';

import { clerkClient } from '@clerk/nextjs/server';
import { revokeSessionLocally } from '@/lib/auth/session-denylist';
import { logger } from '@/lib/logger';
import { ok } from '@/lib/result';
import { authedAction } from '@/lib/safe-action';

export const signOutAction = authedAction
  .metadata({ name: 'auth.signOut', limit: 'auth.signOut' })
  .action(async ({ ctx }) => {
    await revokeSessionLocally(ctx.user.sessionId);
    try {
      const client = await clerkClient();
      await client.sessions.revokeSession(ctx.user.sessionId);
    } catch (cause) {
      logger.error('auth.signout_revoke_failed', { userId: ctx.user.userId, cause });
    }
    logger.info('auth.signout', { userId: ctx.user.userId });
    return ok(null);
  });
