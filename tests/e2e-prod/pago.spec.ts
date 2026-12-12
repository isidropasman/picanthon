import { clerkSetup, setupClerkTestingToken } from '@clerk/testing/playwright';
import { expect, test } from '@playwright/test';
import { Client } from 'pg';

const USER_ID = 'user_3NNSh6exjuCJ3mTqi4dFWYJFS0E';

async function db<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: process.env.DATABASE_URL_UNPOOLED });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

test('compra completa: la orden pasa a pagada solo por el webhook', async ({ page }) => {
  const email = process.env.DEV_USER_B_EMAIL ?? '';
  const password = process.env.DEV_USER_B_PASSWORD ?? '';

  const productId = await db(async (client) => {
    await client.query(
      `insert into profiles (user_id, full_name, street, city, province, postal_code)
       values ($1, 'Cliente B', 'Av. Siempre Viva 742', 'CABA', 'CABA', 'C1414')
       on conflict (user_id) do nothing`,
      [USER_ID],
    );
    const product = await client.query<{ id: string }>(
      `select id from products where status = 'published' and deleted_at is null and stock >= 3 order by price_cents limit 1`,
    );
    await client.query('delete from cart_coupons where user_id = $1', [USER_ID]);
    await client.query('delete from cart_items where user_id = $1', [USER_ID]);
    await client.query('insert into cart_items (user_id, product_id, qty) values ($1, $2, 1)', [
      USER_ID,
      product.rows[0].id,
    ]);
    return product.rows[0].id;
  });

  await clerkSetup({ dotenv: false });
  await setupClerkTestingToken({ page });
  await page.goto('/ingresar');
  await page.locator('input[name="identifier"]').fill(email);
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  const newDevice = page.getByText('Revise su correo electrónico');
  const asked = await newDevice.waitFor({ timeout: 12_000 }).then(
    () => true,
    () => false,
  );
  if (asked) {
    await page.keyboard.type('424242', { delay: 80 });
  }

  await page.waitForURL((url) => !url.pathname.startsWith('/ingresar'), { timeout: 45_000 });
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible();

  await page.goto('/checkout');
  await page.getByRole('button', { name: /^(Pagar|Continuar)/ }).click();
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });

  await page.waitForLoadState('networkidle');
  const form = page.frames().find((frame) => frame !== page.mainFrame() && frame.url().includes('stripe.com'));
  const stripe = (await page.getByRole('textbox', { name: 'Número de tarjeta' }).count()) > 0 ? page : form;
  if (!stripe) throw new Error('No se encontró el formulario de Stripe');
  await stripe.getByRole('textbox', { name: 'Correo electrónico' }).fill('comprador@example.com');
  await stripe.getByRole('textbox', { name: 'Número de tarjeta' }).fill('4242424242424242');
  await stripe.getByRole('textbox', { name: 'Caducidad (MM/AA)' }).fill('12 / 34');
  await stripe.getByRole('textbox', { name: 'Código de seguridad' }).fill('123');
  await stripe.getByRole('textbox', { name: 'Nombre del titular de la tarjeta' }).fill('Cliente B');
  await stripe.getByRole('button', { name: 'Pagar', exact: true }).click();

  await page.waitForURL(/\/checkout\/retorno/, { timeout: 90_000 });

  await expect
    .poll(
      async () =>
        db(async (client) => {
          const order = await client.query<{ status: string }>(
            `select o.status from orders o join order_items i on i.order_id = o.id
             where o.user_id = $1 and i.product_id = $2 order by o.created_at desc limit 1`,
            [USER_ID, productId],
          );
          return order.rows[0]?.status;
        }),
      { timeout: 60_000 },
    )
    .toBe('paid');

  await page.goto('/pedidos');
  await expect(page.getByText(/pagad/i).first()).toBeVisible();
});
