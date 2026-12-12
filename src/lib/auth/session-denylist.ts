import 'server-only';
import { isProduction } from '@/env';
import { logger } from '@/lib/logger';
import { redis } from '@/lib/redis';

const TTL_SECONDS = 300;
const key = (sessionId: string) => `revoked:sess:${sessionId}`;

export async function revokeSessionLocally(sessionId: string): Promise<void> {
  if (!redis) return;
  await redis.set(key(sessionId), 1, { ex: TTL_SECONDS });
}

export async function isSessionRevoked(sessionId: string): Promise<boolean> {
  if (!redis) return isProduction;
  try {
    return (await redis.exists(key(sessionId))) === 1;
  } catch (cause) {
    logger.error('denylist.unavailable', { cause });
    return true;
  }
}
