import 'server-only';
import { Ratelimit } from '@upstash/ratelimit';
import { isProduction } from '@/env';
import { logger } from '@/lib/logger';
import { redis } from '@/lib/redis';
import { err, ok, type Result } from '@/lib/result';

type Window = `${number} s`;
type LimitConfig = { limit: number; window: Window; failClosed: boolean };

const LIMITS = {
  global: { limit: 300, window: '60 s', failClosed: false },
  // Los anónimos se cuentan por IP y en el evento todos comparten red: topes altos para no bloquear al jurado.
  'global.anon': { limit: 3000, window: '60 s', failClosed: false },
  'catalog.search': { limit: 30, window: '10 s', failClosed: false },
  'catalog.search.anon': { limit: 300, window: '10 s', failClosed: false },
  mutations: { limit: 40, window: '60 s', failClosed: false },
  'webhook.payments': { limit: 300, window: '60 s', failClosed: false },
  'cart.mutate': { limit: 30, window: '60 s', failClosed: false },
  'coupon.apply': { limit: 5, window: '60 s', failClosed: true },
  'checkout.create': { limit: 5, window: '60 s', failClosed: true },
  'profile.update': { limit: 10, window: '60 s', failClosed: false },
  'review.create': { limit: 3, window: '60 s', failClosed: true },
  'auth.signOut': { limit: 10, window: '60 s', failClosed: false },
  'admin.mutate': { limit: 60, window: '60 s', failClosed: true },
  'admin.upload': { limit: 20, window: '60 s', failClosed: true },
} satisfies Record<string, LimitConfig>;

export type LimitKey = keyof typeof LIMITS;
export type RateLimited = { code: 'RATE_LIMITED'; retryAfterSeconds: number };

const limiters = new Map<LimitKey, Ratelimit>();

function limiterFor(key: LimitKey): Ratelimit | null {
  if (!redis) return null;
  const existing = limiters.get(key);
  if (existing) return existing;
  const config = LIMITS[key];
  const created = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(config.limit, config.window),
    prefix: `rl:${key}`,
  });
  limiters.set(key, created);
  return created;
}

export async function rateLimit(
  key: LimitKey,
  identifier: string,
): Promise<Result<{ remaining: number }, RateLimited>> {
  const config = LIMITS[key];
  const unavailable = (): Result<{ remaining: number }, RateLimited> =>
    config.failClosed && isProduction
      ? err({ code: 'RATE_LIMITED', retryAfterSeconds: 30 })
      : ok({ remaining: config.limit });

  const limiter = limiterFor(key);
  if (!limiter) return unavailable();
  try {
    const res = await limiter.limit(identifier);
    if (res.success) return ok({ remaining: res.remaining });
    logger.warn('ratelimit.hit', { key });
    return err({
      code: 'RATE_LIMITED',
      retryAfterSeconds: Math.max(1, Math.ceil((res.reset - Date.now()) / 1000)),
    });
  } catch (cause) {
    logger.error('ratelimit.unavailable', { key, cause });
    return unavailable();
  }
}
