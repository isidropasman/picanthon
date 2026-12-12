import { addFromProductPage, emptyCart, expect, signIn, test } from './support';

// No completa el pago: queda un pedido pendiente del usuario B que la app vence sola.
test('6. checkout: el botón de pagar lleva a checkout.stripe.com', async ({ page }) => {
  await signIn(page, 'USER_B');

  await page.goto('/perfil');
  if ((await page.getByLabel('Calle, número, piso y depto').inputValue()) === '') {
    await page.getByLabel('Nombre y apellido').fill('Cliente B de Prueba');
    await page.getByLabel('Calle, número, piso y depto').fill('Bv. Oroño 500');
    await page.getByLabel('Ciudad').fill('Rosario');
    await page.getByLabel('Provincia').selectOption('Santa Fe');
    await page.getByLabel('Código postal').fill('S2000');
    await page.getByRole('button', { name: 'Guardar dirección' }).click();
    await expect(page.getByText('Guardamos tu dirección.')).toBeVisible();
  }

  await emptyCart(page);
  await addFromProductPage(page, 'Sparring de Pitch');

  await page.goto('/carrito');
  await page.getByRole('link', { name: 'Ir al checkout' }).click();
  await expect(page.getByRole('heading', { name: 'Revisá tu pedido' })).toBeVisible();
  await expect(page.getByText('Sparring de Pitch')).toBeVisible();

  await page.getByRole('button', { name: /^(Pagar|Continuar con el pago)/ }).click();
  await page.waitForURL(/^https:\/\/checkout\.stripe\.com\//, { timeout: 45_000, waitUntil: 'commit' });

  await emptyCart(page);
});
