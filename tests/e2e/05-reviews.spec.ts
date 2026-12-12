import { expect, RUN_ID, signIn, test, watchPage, withDb } from './support';

const MARKER = 'E2E reseña';
const PAYLOAD = '<img src=x onerror=alert(1)>';
const BODY = `${MARKER} ${RUN_ID} ${PAYLOAD}`;

// Las reseñas no se pueden borrar desde la app y hay una por usuario y producto: se limpian por marcador.
const deleteTestReviews = () =>
  withDb((client) => client.query('delete from reviews where body like $1', [`${MARKER} %`]));

test.beforeAll(deleteTestReviews);
test.afterAll(deleteTestReviews);

test('9. reseñas: A publica texto con HTML, B y un visitante lo ven como texto', async ({ page, browser, problems }) => {
  await signIn(page, 'USER_A');
  await page.goto('/productos?q=Sparring');
  await page.getByRole('link', { name: 'Sparring de Pitch', exact: true }).click();
  await expect(page).toHaveURL(/\/productos\/[0-9a-f-]{36}$/);
  const productUrl = page.url();

  await page.getByLabel('Tu reseña').fill(BODY);
  await page.getByRole('button', { name: 'Publicar reseña' }).click();
  await expect(page.getByText('Publicamos tu reseña. Gracias por opinar.')).toBeVisible();

  await page.reload();
  await expect(page.getByText(BODY, { exact: true })).toBeVisible();
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  await expect(page.getByText('Ya opinaste sobre este producto.')).toBeVisible();

  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  watchPage(pageB, problems);
  await signIn(pageB, 'USER_B');
  await pageB.goto(productUrl);
  await expect(pageB.getByText(BODY, { exact: true })).toBeVisible();
  await expect(pageB.locator('img[src="x"]')).toHaveCount(0);
  await expect(pageB.getByLabel('Tu reseña')).toBeVisible();
  await contextB.close();

  const anonymous = await browser.newContext();
  const visitor = await anonymous.newPage();
  watchPage(visitor, problems);
  await visitor.goto(productUrl);
  await expect(visitor.getByText(BODY, { exact: true })).toBeVisible();
  await expect(visitor.locator('img[src="x"]')).toHaveCount(0);
  await expect(visitor.getByText('para dejar tu reseña.')).toBeVisible();
  await anonymous.close();

  expect(problems.dialogs).toEqual([]);
});
