// Los tests corren contra un Postgres local descartable, nunca contra Neon.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://localhost:5432/picanthon_test';
process.env.CLERK_SECRET_KEY ??= 'sk_test_placeholder';
process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ??= 'pk_test_placeholder';
process.env.APP_URL ??= 'http://localhost:3000';
process.env.BLOB_PUBLIC_HOSTNAME ??= 'example.public.blob.vercel-storage.com';
process.env.PAYMENT_SECRET_KEY ??= 'sk_test_placeholder';
process.env.PAYMENT_WEBHOOK_SECRET ??= 'whsec_test_placeholder';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.KV_REST_API_URL;
