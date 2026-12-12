import { expect, RUN_ID, signIn, test } from './support';

test('8. perfil: editar dirección, recargar y verla guardada', async ({ page }) => {
  await signIn(page, 'USER_A');
  await page.goto('/perfil');

  const street = `Av. Corrientes 1234 piso ${RUN_ID}`;
  await page.getByLabel('Nombre y apellido').fill('Cliente A de Prueba');
  await page.getByLabel('Calle, número, piso y depto').fill(street);
  await page.getByLabel('Ciudad').fill('Rosario');
  await page.getByLabel('Provincia').selectOption('Santa Fe');
  await page.getByLabel('Código postal').fill('s2000');
  await page.getByRole('button', { name: 'Guardar dirección' }).click();
  await expect(page.getByText('Guardamos tu dirección.')).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('Calle, número, piso y depto')).toHaveValue(street);
  await expect(page.getByLabel('Ciudad')).toHaveValue('Rosario');
  await expect(page.getByLabel('Provincia')).toHaveValue('Santa Fe');
  await expect(page.getByLabel('Código postal')).toHaveValue('S2000');
});
