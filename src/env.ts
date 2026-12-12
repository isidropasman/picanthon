import { createEnv } from '@t3-oss/env-nextjs';
import { z } from 'zod';

export const env = createEnv({
  server: {
    DATABASE_URL: z.url(),
    DATABASE_URL_UNPOOLED: z.url().optional(),
    CLERK_SECRET_KEY: z.string().min(1),
    UPSTASH_REDIS_REST_URL: z.url().optional(),
    UPSTASH_REDIS_REST_TOKEN: z.string().min(1).optional(),
    BLOB_READ_WRITE_TOKEN: z.string().min(1).optional(),
    BLOB_PUBLIC_HOSTNAME: z.string().min(1),
    APP_URL: z.url(),
    ADMIN_HOST: z.string().min(1).optional(),
    PAYMENT_PROVIDER: z.literal('stripe').default('stripe'),
    PAYMENT_SECRET_KEY: z.string().min(1).optional(),
    PAYMENT_WEBHOOK_SECRET: z.string().min(1).optional(),
    PAYMENT_ACCOUNT_ID: z.string().min(1).optional(),
    ADMIN_REQUIRE_MFA: z.enum(['true', 'false']).default('false'),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    VERCEL_ENV: z.enum(['development', 'preview', 'production']).optional(),
  },
  client: {
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: z.string().min(1),
  },
  runtimeEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
    CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY,
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN,
    BLOB_READ_WRITE_TOKEN: process.env.BLOB_READ_WRITE_TOKEN,
    BLOB_PUBLIC_HOSTNAME: process.env.BLOB_PUBLIC_HOSTNAME,
    APP_URL: process.env.APP_URL,
    ADMIN_HOST: process.env.ADMIN_HOST,
    PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
    PAYMENT_SECRET_KEY: process.env.PAYMENT_SECRET_KEY ?? process.env.STRIPE_SECRET_KEY,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET ?? process.env.STRIPE_WEBHOOK_SECRET,
    PAYMENT_ACCOUNT_ID: process.env.PAYMENT_ACCOUNT_ID,
    ADMIN_REQUIRE_MFA: process.env.ADMIN_REQUIRE_MFA,
    NODE_ENV: process.env.NODE_ENV,
    VERCEL_ENV: process.env.VERCEL_ENV,
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
  },
  emptyStringAsUndefined: true,
});

// Preview y local comparten los fallbacks permisivos; solo el deploy real falla cerrado.
export const isProduction = env.VERCEL_ENV === 'production';
