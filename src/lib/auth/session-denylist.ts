import 'server-only';
import { clerkClient } from '@clerk/nextjs/server';
import { isProduction } from '@/env';
import { logger } from '@/lib/logger';
import { redis } from '@/lib/redis';

const TTL_SECONDS = 300;
const key = (sessionId: string) => `revoked:sess:${sessionId}`;

export async function revokeSessionLocally(sessionId: string): Promise<void> {
  if (!redis) return;
  await redis.set(key(sessionId), 1, { ex: TTL_SECONDS });
}

// Con Redis caído la verdad sale de Clerk: un flood contra Redis no desloguea a todos
// y una cookie robada tampoco sobrevive al logout.
async function revokedAccordingToClerk(sessionId: string): Promise<boolean> {
  try {
    const client = await clerkClient();
    const session = await client.sessions.getSession(sessionId);
    return session.status !== 'active';
  } catch (cause) {
    logger.error('denylist.fallback_failed', { cause });
    return true;
  }
}

export async function isSessionRevoked(sessionId: string): Promise<boolean> {
  if (!redis) {
    if (isProduction) logger.error('denylist.unconfigured');
    return isProduction;
  }
  try {
    return (await redis.exists(key(sessionId))) === 1;
  } catch (cause) {
    logger.error('denylist.unavailable', { cause });
    return revokedAccordingToClerk(sessionId);
  }
}
