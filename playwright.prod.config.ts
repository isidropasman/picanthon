import { defineConfig, devices } from '@playwright/test';
import { config as loadEnv } from 'dotenv';

loadEnv({ path: ['.env.local', '.env.users.local'], quiet: true });

export default defineConfig({
  testDir: 'tests/e2e-prod',
  outputDir: 'test-results/prod',
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  reporter: [['list']],
  use: {
    baseURL: process.env.PROD_URL ?? 'https://zent-ecom.vercel.app',
    locale: 'es-AR',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
  },
});
