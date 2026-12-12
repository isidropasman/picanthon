import { clerk, clerkSetup, setupClerkTestingToken } from '@clerk/testing/playwright';
import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { Client } from 'pg';

export type Persona = 'ADMIN' | 'USER_A' | 'USER_B';

export const RUN_ID = Date.now().toString(36);

export function credentials(persona: Persona): { email: string; password: string } {
  const email = process.env[`DEV_${persona}_EMAIL`];
  const password = process.env[`DEV_${persona}_PASSWORD`];
  if (!email || !password) throw new Error(`Faltan DEV_${persona}_EMAIL/PASSWORD en .env.users.local`);
  return { email, password };
}

// El token se pide en el proyecto de setup; si el worker se reinició tras una falla, el entorno se perdió.
async function ensureTestingToken(page: Page): Promise<void> {
  if (!process.env.CLERK_FAPI) await clerkSetup({ dotenv: false });
  await setupClerkTestingToken({ page });
}

export async function signIn(page: Page, persona: Persona): Promise<void> {
  const { email, password } = credentials(persona);
  await ensureTestingToken(page);
  await page.goto('/');
  await clerk.signIn({ page, signInParams: { strategy: 'password', identifier: email, password } });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible();
}

export async function signInThroughUi(page: Page, persona: Persona): Promise<void> {
  const { email, password } = credentials(persona);
  await ensureTestingToken(page);
  await page.goto('/ingresar');
  await page.locator('input[name="identifier"]').fill(email);
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible();
}

export function parseCents(text: string): number {
  const digits = text.replace(/[^\d]/g, '');
  if (digits === '') throw new Error(`No hay un monto en "${text}"`);
  return Number.parseInt(digits, 10);
}

export async function centsOf(locator: Locator): Promise<number> {
  return parseCents(await locator.innerText());
}

export async function withDb<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const connectionString = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Falta DATABASE_URL');
  const client = new Client({ connectionString });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

type BrowserProblems = { csp: string[]; hydration: string[]; pageErrors: string[]; dialogs: string[] };

export function watchPage(page: Page, problems: BrowserProblems): void {
  page.on('console', (message) => {
    const text = message.text();
    if (/Content Security Policy|Refused to (load|execute|apply|connect|frame)/i.test(text)) {
      problems.csp.push(`${page.url()} :: ${text}`);
    }
    if (/hydrat/i.test(text) && message.type() === 'error') problems.hydration.push(`${page.url()} :: ${text}`);
  });
  page.on('pageerror', (error) => problems.pageErrors.push(`${page.url()} :: ${error.message}`));
  page.on('dialog', (dialog) => {
    problems.dialogs.push(`${page.url()} :: ${dialog.type()} ${dialog.message()}`);
    void dialog.dismiss();
  });
}

export const test = base.extend<{ problems: BrowserProblems }>({
  problems: [
    async ({ context }, use, testInfo) => {
      const problems: BrowserProblems = { csp: [], hydration: [], pageErrors: [], dialogs: [] };
      context.on('page', (page) => watchPage(page, problems));
      await use(problems);
      await testInfo.attach('browser-problems', {
        body: JSON.stringify(problems, null, 2),
        contentType: 'application/json',
      });
      expect.soft(problems.csp, 'violaciones de CSP').toEqual([]);
      expect.soft(problems.hydration, 'errores de hidratación').toEqual([]);
      expect.soft(problems.dialogs, 'dialogs disparados').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
