import { expect, parseCents, test } from './support';

test('2. catálogo: 12 productos, búsqueda y filtro por empresa', async ({ page }) => {
  await page.goto('/productos');
  const cards = page.locator('ul > li').filter({ has: page.locator('a[href^="/productos/"]') });
  expect(await cards.count()).toBeGreaterThanOrEqual(10);
  await expect(page.getByRole('status').filter({ hasText: /agentes?/ })).toContainText(/\d+ agentes/);

  for (const image of await cards.locator('img').all()) {
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
  }

  await page.getByLabel('Buscar').fill('Triager');
  await page.getByRole('button', { name: 'Buscar' }).click();
  await expect(page).toHaveURL(/q=Triager/);
  await expect(page.getByRole('link', { name: 'Triager', exact: true })).toBeVisible();
  expect(await cards.count()).toBeGreaterThanOrEqual(1);
  expect(await cards.count()).toBeLessThan(10);

  await page.goto('/productos');
  await page.getByRole('navigation', { name: 'Filtrar por empresa' }).getByRole('link', { name: 'Faraday' }).click();
  await expect(page).toHaveURL(/categoria=faraday/);
  await expect(page.getByRole('heading', { name: 'Agentes inspirados en Faraday' })).toBeVisible();
  const faradayCount = await cards.count();
  expect(faradayCount).toBeGreaterThanOrEqual(1);
  await expect(cards.filter({ hasText: 'Faraday' })).toHaveCount(faradayCount);
});

test('3. detalle: precio, stock e imagen visibles', async ({ page }) => {
  await page.goto('/productos?q=Conciliador');
  await page.getByRole('link', { name: 'Conciliador', exact: true }).click();
  await expect(page).toHaveURL(/\/productos\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Conciliador' })).toBeVisible();

  const price = page.locator('p.text-3xl');
  await expect(price).toBeVisible();
  expect(parseCents(await price.innerText())).toBeGreaterThan(0);
  await expect(page.getByText(/\d+ disponibles|Queda 1 disponible|Sin stock/).first()).toBeVisible();

  const cover = page.getByRole('img', { name: 'Portada del agente Conciliador' });
  await expect(cover).toBeVisible();
  await expect.poll(() => cover.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
});
