import { expect, signInThroughUi, test } from './support';

test('1. login por la UI, logout con el botón del header y reingreso', async ({ page, browser }) => {
  await signInThroughUi(page, 'USER_A');

  await page.goto('/pedidos');
  await expect(page.getByRole('heading', { name: 'Mis pedidos' })).toBeVisible();

  const stolenSession = await page.context().storageState();

  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page.getByRole('link', { name: 'Ingresar', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toHaveCount(0);

  await page.goto('/pedidos');
  await expect(page).toHaveURL(/\/ingresar/);

  const replay = await browser.newContext({ storageState: stolenSession });
  const replayed = await replay.request.get('/pedidos', { maxRedirects: 0 });
  expect([307, 401], 'las cookies de la sesión cerrada ya no abren /pedidos').toContain(replayed.status());
  await replay.close();

  await signInThroughUi(page, 'USER_A');
  await page.goto('/pedidos');
  await expect(page.getByRole('heading', { name: 'Mis pedidos' })).toBeVisible();
});

test('1b. /pedidos sin sesión redirige a /ingresar', async ({ page, request }) => {
  const response = await request.get('/pedidos', { maxRedirects: 0 });
  expect([307, 401]).toContain(response.status());
  await page.goto('/pedidos');
  await expect(page).toHaveURL(/\/ingresar/);
});
