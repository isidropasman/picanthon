import type { Page } from '@playwright/test';
import { addFromProductPage, centsOf, emptyCart, expect, signIn, test } from './support';

const summaryValue = (page: Page, label: string) =>
  page.getByRole('complementary', { name: 'Resumen' }).locator('div', { hasText: label }).locator('dd').last();

test('4 y 5. carrito: agregar, cambiar cantidad, quitar, cupón válido e inválido', async ({ page }) => {
  await signIn(page, 'USER_A');
  await emptyCart(page);

  const conciliador = await addFromProductPage(page, 'Conciliador');
  const cobrador = await addFromProductPage(page, 'Cobrador');

  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await expect(page).toHaveURL(/\/carrito$/);
  const total = summaryValue(page, 'Total');
  const subtotal = summaryValue(page, 'Subtotal');
  const discount = summaryValue(page, 'Descuento');
  await expect.poll(() => centsOf(total)).toBe(conciliador + cobrador);

  await page.getByLabel('Cantidad de Conciliador').selectOption('3');
  await expect.poll(() => centsOf(total)).toBe(conciliador * 3 + cobrador);

  await page
    .getByRole('listitem')
    .filter({ hasText: 'Cobrador' })
    .getByRole('button', { name: 'Quitar', exact: true })
    .click();
  await expect(page.getByRole('link', { name: 'Cobrador' })).toHaveCount(0);
  await expect.poll(() => centsOf(total)).toBe(conciliador * 3);

  await page.reload();
  await expect.poll(() => centsOf(total), 'el total persiste en el servidor').toBe(conciliador * 3);

  await page.getByLabel('Cupón de descuento').fill('NOEXISTE-E2E');
  await page.getByRole('button', { name: 'Aplicar' }).click();
  await expect(page.getByText('El cupón no es válido.')).toBeVisible();
  await expect.poll(() => centsOf(total)).toBe(conciliador * 3);

  await page.getByLabel('Cupón de descuento').fill('PICANTE10');
  await page.getByRole('button', { name: 'Aplicar' }).click();
  await expect(page.getByText('Cupón aplicado:')).toContainText('PICANTE10');
  const expectedDiscount = Math.floor((conciliador * 3 * 10) / 100);
  await expect.poll(() => centsOf(discount)).toBe(expectedDiscount);
  expect(await centsOf(subtotal)).toBe(conciliador * 3);
  expect(await centsOf(total)).toBe(conciliador * 3 - expectedDiscount);

  await emptyCart(page);
});
