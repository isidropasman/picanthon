import sharp from 'sharp';
import { catalogSearchUrl, expect, RUN_ID, signIn, test, watchPage } from './support';

const NAME = `E2E Agente ${RUN_ID}`;
const EDITED_NAME = `${NAME} editado`;

const coverPng = () =>
  sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 230, g: 60, b: 40 } } })
    .png()
    .toBuffer();

test('10. admin: alta con imagen, edición, precio, catálogo público, borrado y pedidos', async ({
  page,
  browser,
  problems,
}) => {
  await signIn(page, 'ADMIN');

  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Administración' })).toBeVisible();

  await page.goto('/admin/productos/nuevo');
  await page.getByLabel('Nombre').fill(NAME);
  await page.getByLabel('Descripción').fill('Agente creado por el recorrido e2e.\nSe borra al terminar.');
  await page.getByLabel('Empresa').selectOption('talo-pay');
  await page.getByLabel('Estado').selectOption('published');
  await page.getByLabel('Precio (ARS)').fill('123456,50');
  await page.getByLabel('Stock inicial').fill('7');
  await page
    .getByLabel('Subir imagen del agente')
    .setInputFiles({ name: 'portada.png', mimeType: 'image/png', buffer: await coverPng() });
  await expect(page.getByText('Imagen subida. Se aplica cuando guardás.')).toBeVisible();
  await page.getByRole('button', { name: 'Crear agente' }).click();
  await expect(page).toHaveURL(/\/admin\/productos\/[0-9a-f-]{36}$/);
  const productId = page.url().split('/').pop() ?? '';
  await expect(page.getByRole('heading', { level: 1, name: NAME })).toBeVisible();

  await page.getByLabel('Nombre').fill(EDITED_NAME);
  await page.getByRole('button', { name: 'Guardar datos' }).click();
  await expect(page.getByRole('heading', { level: 1, name: EDITED_NAME })).toBeVisible();

  await page.getByLabel('Precio (ARS)').fill('99999,00');
  await page.getByRole('button', { name: 'Cambiar precio' }).click();
  await expect(page.getByText('Precio: $ 123.456,50 → $ 99.999,00')).toBeVisible();

  const anonymous = await browser.newContext();
  const visitor = await anonymous.newPage();
  watchPage(visitor, problems);
  await visitor.goto(catalogSearchUrl(NAME));
  const card = visitor.getByRole('listitem').filter({ hasText: EDITED_NAME });
  await expect(card).toBeVisible();
  await expect(card).toContainText('99.999,00');
  const thumbnail = card.locator('img');
  await expect.poll(() => thumbnail.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);

  await card.getByRole('link', { name: EDITED_NAME }).click();
  await expect(visitor).toHaveURL(new RegExp(`/productos/${productId}$`));
  await expect(visitor.locator('p.text-3xl')).toContainText('99.999,00');
  await expect(visitor.getByText('7 disponibles')).toBeVisible();
  const cover = visitor.getByRole('img', { name: `Portada del agente ${EDITED_NAME}` });
  await expect(cover).toBeVisible();
  await expect.poll(() => cover.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Borrar agente' }).click();
  await page.getByRole('button', { name: 'Sí, borrar' }).click();
  await expect(page).toHaveURL(/\/admin\/productos$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Agentes' })).toBeVisible();
  await expect(page.getByRole('link', { name: EDITED_NAME })).toHaveCount(0);

  const gone = await visitor.goto(`/productos/${productId}`);
  expect(gone?.status()).toBe(404);
  await visitor.goto(catalogSearchUrl(NAME));
  await expect(visitor.getByText('Sin resultados')).toBeVisible();
  await anonymous.close();

  await page.goto('/admin/pedidos');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Pedidos');
});

test('10b. un cliente común recibe 404 en /admin', async ({ page }) => {
  await signIn(page, 'USER_A');
  for (const path of ['/admin', '/admin/productos', '/admin/pedidos']) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
  }
  await expect(page.getByRole('heading', { name: 'Administración' })).toHaveCount(0);
});
