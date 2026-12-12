import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/client';
import { cartCoupons, cartItems, couponRedemptions, orderItems, orders, products } from '@/db/schema';
import { createOrder, releaseOrders, startCheckout, sweepExpiredOrders } from '@/features/checkout/create-order';
import { startCheckoutSchema } from '@/features/checkout/schemas';
import { upsertProfile } from '@/features/profile/dal';
import { MAX_ORDER_TOTAL_CENTS, ORDER_TTL_MINUTES, STORE_CURRENCY } from '@/lib/money';
import {
  ADDRESS,
  applyCoupon,
  backdateOrder,
  fakeGateway,
  makeCoupon,
  makeProduct,
  makeProfile,
  orderById,
  ordersOf,
  putInCart,
  redeemedCount,
  resetDb,
  stockOf,
} from './checkout-fixtures';

const USER_A = 'user_checkout_a';
const USER_B = 'user_checkout_b';

async function onlyOrder(userId: string) {
  const rows = await ordersOf(userId);
  expect(rows).toHaveLength(1);
  const [order] = rows;
  if (!order) throw new Error('sin orden');
  return order;
}

beforeEach(resetDb);

describe('startCheckout: la orden es una foto armada desde la base', () => {
  it('congela ítems, precios, totales, moneda y dirección, reserva stock y crea una sola sesión', async () => {
    const gateway = fakeGateway();
    const a = await makeProduct({ name: 'Agente Uno', priceCents: 150_000, stock: 5 });
    const b = await makeProduct({ name: 'Agente Dos', priceCents: 200_000, stock: 3 });
    await makeProfile(USER_A);
    await putInCart(USER_A, a, 2);
    await putInCart(USER_A, b, 1);

    const result = await startCheckout(USER_A, gateway);

    expect(result.ok).toBe(true);
    const order = await onlyOrder(USER_A);
    expect(order).toMatchObject({
      status: 'pending',
      currency: STORE_CURRENCY,
      subtotalCents: 500_000,
      discountCents: 0,
      totalCents: 500_000,
      couponId: null,
      shippingAddress: ADDRESS,
      provider: 'stripe',
      providerSessionId: `cs_test_${order.id}`,
      paidAt: null,
    });
    const ttlMs = order.expiresAt.getTime() - order.createdAt.getTime();
    expect(Math.abs(ttlMs - ORDER_TTL_MINUTES * 60_000)).toBeLessThan(5_000);

    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    expect(items.map((i) => [i.productName, i.unitPriceCents, i.qty, i.lineTotalCents]).sort()).toEqual([
      ['Agente Dos', 200_000, 1, 200_000],
      ['Agente Uno', 150_000, 2, 300_000],
    ]);
    expect(await stockOf(a)).toBe(3);
    expect(await stockOf(b)).toBe(2);

    expect(gateway.sessions.get(`cs_test_${order.id}`)).toMatchObject({ totalCents: 500_000, currency: 'ARS' });
    if (result.ok) expect(result.value.checkoutUrl).toBe(`https://checkout.stripe.com/c/pay/cs_test_${order.id}`);
  });

  it('la acción no acepta ningún campo del cliente', () => {
    expect(startCheckoutSchema.safeParse({}).success).toBe(true);
    for (const extra of [{ total: 1 }, { price: 1 }, { orderId: 'x' }, { userId: USER_B }, { currency: 'USD' }]) {
      expect(startCheckoutSchema.safeParse(extra).success).toBe(false);
    }
  });

  it('sin perfil devuelve PROFILE_REQUIRED y no reserva nada', async () => {
    const p = await makeProduct({ stock: 2 });
    await putInCart(USER_A, p, 1);
    const result = await startCheckout(USER_A, fakeGateway());
    expect(result).toMatchObject({ ok: false, error: { code: 'PROFILE_REQUIRED' } });
    expect(await ordersOf(USER_A)).toHaveLength(0);
    expect(await stockOf(p)).toBe(2);
  });

  it('carrito vacío devuelve CART_CHANGED', async () => {
    await makeProfile(USER_A);
    expect(await startCheckout(USER_A, fakeGateway())).toMatchObject({ ok: false, error: { code: 'CART_CHANGED' } });
  });

  it('producto dado de baja: CART_CHANGED y la línea sale del carrito', async () => {
    const p = await makeProduct({ status: 'draft' });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 1);
    expect(await startCheckout(USER_A, fakeGateway())).toMatchObject({ ok: false, error: { code: 'CART_CHANGED' } });
    expect(await db.select().from(cartItems).where(eq(cartItems.userId, USER_A))).toHaveLength(0);
    expect(await ordersOf(USER_A)).toHaveLength(0);
  });

  it('cobra el precio vigente en la base, no uno anterior', async () => {
    const p = await makeProduct({ priceCents: 150_000 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 1);
    await db.update(products).set({ priceCents: 420_000 }).where(eq(products.id, p));
    await startCheckout(USER_A, fakeGateway());
    expect((await onlyOrder(USER_A)).totalCents).toBe(420_000);
  });

  it('stock insuficiente bloquea con OUT_OF_STOCK sin reservar', async () => {
    const p = await makeProduct({ stock: 1 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 3);
    expect(await startCheckout(USER_A, fakeGateway())).toMatchObject({ ok: false, error: { code: 'OUT_OF_STOCK' } });
    expect(await stockOf(p)).toBe(1);
    expect(await ordersOf(USER_A)).toHaveLength(0);
  });

  it('total por debajo del mínimo cobrable: VALIDATION', async () => {
    const p = await makeProduct({ priceCents: 500 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 1);
    expect(await startCheckout(USER_A, fakeGateway())).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(await ordersOf(USER_A)).toHaveLength(0);
  });

  it('RT-16: total por encima del máximo de la pasarela: ORDER_TOO_LARGE y nada reservado', async () => {
    const p = await makeProduct({ priceCents: 60_000_000, stock: 5 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 2);
    expect(120_000_000).toBeGreaterThan(MAX_ORDER_TOTAL_CENTS);
    const gateway = fakeGateway();
    expect(await startCheckout(USER_A, gateway)).toMatchObject({ ok: false, error: { code: 'ORDER_TOO_LARGE' } });
    expect(await ordersOf(USER_A)).toHaveLength(0);
    expect(await stockOf(p)).toBe(5);
    expect(gateway.created).toBe(0);
  });

  it('editar el perfil después no cambia la dirección de la orden', async () => {
    const p = await makeProduct();
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 1);
    await startCheckout(USER_A, fakeGateway());
    const before = await onlyOrder(USER_A);

    await upsertProfile(USER_A, {
      fullName: 'Ada Lovelace',
      street: 'Calle Nueva 1',
      city: 'Córdoba',
      province: 'Córdoba',
      postalCode: 'X5000',
    });

    expect((await orderById(before.id)).shippingAddress).toEqual(ADDRESS);
  });
});

describe('carreras', () => {
  it('último stock, dos usuarios en paralelo: una sola orden', async () => {
    const p = await makeProduct({ stock: 1 });
    for (const user of [USER_A, USER_B]) {
      await makeProfile(user);
      await putInCart(user, p, 1);
    }
    const gateway = fakeGateway();

    const results = await Promise.all([startCheckout(USER_A, gateway), startCheckout(USER_B, gateway)]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ error: { code: 'OUT_OF_STOCK' } });
    expect(await db.select().from(orders)).toHaveLength(1);
    expect(await stockOf(p)).toBe(0);
  });

  it('cupón de un solo uso, ocho usuarios en paralelo: una sola redención', async () => {
    const p = await makeProduct({ stock: 50, priceCents: 300_000 });
    const coupon = await makeCoupon({ maxRedemptions: 1 });
    const users = Array.from({ length: 8 }, (_, i) => `user_coupon_race_${i}`);
    for (const user of users) {
      await makeProfile(user);
      await putInCart(user, p, 1);
      await applyCoupon(user, coupon);
    }
    const gateway = fakeGateway();

    const results = await Promise.all(users.map((user) => startCheckout(user, gateway)));

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    for (const failed of results.filter((r) => !r.ok)) {
      expect(failed).toMatchObject({ error: { code: 'COUPON_INVALID' } });
    }
    expect(await redeemedCount(coupon)).toBe(1);
    expect(await db.select().from(couponRedemptions)).toHaveLength(1);
    const all = await db.select().from(orders);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ couponId: coupon, discountCents: 30_000, totalCents: 270_000 });
    expect(await stockOf(p)).toBe(49);
    // A quien perdió la carrera se le quita el cupón del carrito: ve el total sin descuento.
    expect(await db.select().from(cartCoupons)).toHaveLength(1);
  });

  // Con productos distintos no hay lock de producto compartido que ponga a los usuarios en fila:
  // la única barrera es el resultado de consumeCoupon.
  it('cupón de un solo uso, ocho usuarios con productos distintos en paralelo: una sola redención', async () => {
    const coupon = await makeCoupon({ maxRedemptions: 1 });
    const users = Array.from({ length: 8 }, (_, i) => `user_coupon_split_${i}`);
    for (const user of users) {
      const p = await makeProduct({ stock: 50, priceCents: 300_000 });
      await makeProfile(user);
      await putInCart(user, p, 1);
      await applyCoupon(user, coupon);
    }
    const gateway = fakeGateway();

    const results = await Promise.all(users.map((user) => startCheckout(user, gateway)));

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    for (const failed of results.filter((r) => !r.ok)) {
      expect(failed).toMatchObject({ error: { code: 'COUPON_INVALID' } });
    }
    expect(await redeemedCount(coupon)).toBe(1);
    expect(await db.select().from(couponRedemptions)).toHaveLength(1);
    const all = await db.select().from(orders);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ couponId: coupon, discountCents: 30_000, totalCents: 270_000 });
  });

  it('el mismo usuario no redime dos veces el mismo cupón', async () => {
    const p = await makeProduct({ stock: 10, priceCents: 300_000 });
    const coupon = await makeCoupon({ maxRedemptions: 100 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 1);
    await applyCoupon(USER_A, coupon);
    const first = await createOrder(USER_A);
    expect(first.ok).toBe(true);
    await db.update(orders).set({ status: 'cancelled', closedAt: new Date() }).where(eq(orders.userId, USER_A));

    await putInCart(USER_A, p, 2);
    const second = await createOrder(USER_A);

    expect(second).toMatchObject({ ok: false, error: { code: 'COUPON_INVALID' } });
    expect(await redeemedCount(coupon)).toBe(1);
  });

  it('doble clic, cinco checkouts en paralelo: una sola orden pending y una sola sesión', async () => {
    const p = await makeProduct({ stock: 5 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 2);
    const gateway = fakeGateway();

    const results = await Promise.all(Array.from({ length: 5 }, () => startCheckout(USER_A, gateway)));

    expect(results.every((r) => r.ok)).toBe(true);
    expect(new Set(results.map((r) => (r.ok ? r.value.checkoutUrl : null))).size).toBe(1);
    const order = await onlyOrder(USER_A);
    expect(order.status).toBe('pending');
    expect(gateway.created).toBe(1);
    expect(await stockOf(p)).toBe(3);
  });

  it('el índice único impide una segunda pending del mismo usuario aunque se saltee el código', async () => {
    const p = await makeProduct();
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 1);
    await createOrder(USER_A);
    await expect(
      db.insert(orders).values({
        userId: USER_A,
        currency: 'ARS',
        subtotalCents: 150_000,
        totalCents: 150_000,
        shippingAddress: ADDRESS,
        provider: 'stripe',
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toThrow();
  });
});

describe('cupones en el checkout', () => {
  it('RT-01: cupón de categoría descuenta solo sobre las líneas elegibles, igual que el carrito', async () => {
    const cheap = await makeProduct({ priceCents: 120_000, category: 'faraday' });
    const expensive = await makeProduct({ priceCents: 900_000, category: 'picante' });
    const coupon = await makeCoupon({ type: 'percent', value: 50, category: 'faraday' });
    await makeProfile(USER_A);
    await putInCart(USER_A, cheap, 1);
    await putInCart(USER_A, expensive, 1);
    await applyCoupon(USER_A, coupon);

    await startCheckout(USER_A, fakeGateway());

    expect(await onlyOrder(USER_A)).toMatchObject({
      subtotalCents: 1_020_000,
      discountCents: 60_000,
      totalCents: 960_000,
      couponId: coupon,
    });
  });

  it('RT-01: el mínimo del cupón se revalida contra la base elegible dentro de la transacción', async () => {
    const cheap = await makeProduct({ priceCents: 120_000, category: 'faraday' });
    const expensive = await makeProduct({ priceCents: 900_000, category: 'picante' });
    const coupon = await makeCoupon({ category: 'faraday', minSubtotalCents: 500_000 });
    await makeProfile(USER_A);
    await putInCart(USER_A, cheap, 1);
    await putInCart(USER_A, expensive, 1);
    await applyCoupon(USER_A, coupon);

    const result = await startCheckout(USER_A, fakeGateway());

    expect(result).toMatchObject({ ok: false, error: { code: 'COUPON_INVALID' } });
    expect(await ordersOf(USER_A)).toHaveLength(0);
    expect(await redeemedCount(coupon)).toBe(0);
    expect(await db.select().from(cartCoupons)).toHaveLength(0);
  });

  it('un cupón del 100% nunca deja el total en cero', async () => {
    const p = await makeProduct({ priceCents: 300_000 });
    const coupon = await makeCoupon({ value: 100 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 1);
    await applyCoupon(USER_A, coupon);
    await startCheckout(USER_A, fakeGateway());
    const order = await onlyOrder(USER_A);
    expect(order.totalCents).toBeGreaterThan(0);
    expect(order.totalCents).toBe(order.subtotalCents - order.discountCents);
  });
});

describe('expiración y liberación', () => {
  it('el barrido vence la orden, devuelve stock y cupón y cierra la sesión de la pasarela', async () => {
    const p = await makeProduct({ stock: 4, priceCents: 300_000 });
    const coupon = await makeCoupon({ maxRedemptions: 1 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 3);
    await applyCoupon(USER_A, coupon);
    const gateway = fakeGateway();
    await startCheckout(USER_A, gateway);
    const order = await onlyOrder(USER_A);
    expect(await stockOf(p)).toBe(1);
    expect(await redeemedCount(coupon)).toBe(1);

    await backdateOrder(order.id, 1);
    await sweepExpiredOrders(gateway);
    await sweepExpiredOrders(gateway);

    expect(await orderById(order.id)).toMatchObject({ status: 'expired', paidAt: null });
    expect(await stockOf(p)).toBe(4);
    expect(await redeemedCount(coupon)).toBe(0);
    expect(await db.select().from(couponRedemptions)).toHaveLength(0);
    expect(gateway.sessions.get(gateway.sessionFor(order.id))?.state).toBe('expired');
  });

  it('el barrido no toca órdenes vigentes', async () => {
    const p = await makeProduct({ stock: 4 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 1);
    const gateway = fakeGateway();
    await startCheckout(USER_A, gateway);
    await sweepExpiredOrders(gateway);
    expect((await onlyOrder(USER_A)).status).toBe('pending');
    expect(await stockOf(p)).toBe(3);
  });

  it('RT-07: si la sesión de la orden vencida ya está pagada, no se libera', async () => {
    const p = await makeProduct({ stock: 2 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 2);
    const gateway = fakeGateway();
    await startCheckout(USER_A, gateway);
    const order = await onlyOrder(USER_A);
    const session = gateway.sessions.get(gateway.sessionFor(order.id));
    if (session) session.state = 'complete';

    await backdateOrder(order.id, 1);
    await sweepExpiredOrders(gateway);

    expect((await orderById(order.id)).status).toBe('pending');
    expect(await stockOf(p)).toBe(0);
    // Tampoco la reemplaza un checkout nuevo: el webhook decide.
    expect(await startCheckout(USER_A, gateway)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect((await orderById(order.id)).status).toBe('pending');
  });

  it('RT-08: una orden que falla en el barrido no frena a las demás ni tira', async () => {
    const p = await makeProduct({ stock: 4 });
    for (const user of [USER_A, USER_B]) {
      await makeProfile(user);
      await putInCart(user, p, 1);
    }
    const gateway = fakeGateway();
    await startCheckout(USER_A, gateway);
    const withSession = await onlyOrder(USER_A);
    await createOrder(USER_B);
    const sessionless = await onlyOrder(USER_B);
    await backdateOrder(withSession.id, 5);
    await backdateOrder(sessionless.id, 1);

    gateway.failExpire = true;
    await expect(sweepExpiredOrders(gateway)).resolves.toBeUndefined();

    expect((await orderById(withSession.id)).status).toBe('pending');
    expect((await orderById(sessionless.id)).status).toBe('expired');
    expect(await stockOf(p)).toBe(3);
  });

  it('liberar dos veces no duplica el stock, y una orden paga no se libera', async () => {
    const p = await makeProduct({ stock: 4 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 2);
    await createOrder(USER_A);
    const order = await onlyOrder(USER_A);

    const [first, second] = await Promise.all([
      db.transaction((tx) => releaseOrders(tx, [order.id], 'expired')),
      db.transaction((tx) => releaseOrders(tx, [order.id], 'cancelled')),
    ]);
    expect(first.length + second.length).toBe(1);
    expect(await stockOf(p)).toBe(4);

    await putInCart(USER_A, p, 1);
    await createOrder(USER_A);
    const [, paidOrder] = await ordersOf(USER_A);
    if (!paidOrder) throw new Error('sin segunda orden');
    await db
      .update(orders)
      .set({ status: 'paid', paidAt: sql`now()`, providerPaymentId: 'pi_manual' })
      .where(eq(orders.id, paidOrder.id));
    expect(await db.transaction((tx) => releaseOrders(tx, [paidOrder.id], 'expired'))).toEqual([]);
    expect((await orderById(paidOrder.id)).status).toBe('paid');
    expect(await stockOf(p)).toBe(3);
  });
});

describe('reemplazo de la orden pendiente', () => {
  it('RT-02: cambiar el carrito cancela la pendiente, vence su sesión, devuelve stock y hereda el vencimiento', async () => {
    const a = await makeProduct({ stock: 5 });
    const b = await makeProduct({ stock: 5, priceCents: 250_000 });
    await makeProfile(USER_A);
    await putInCart(USER_A, a, 2);
    const gateway = fakeGateway();
    await startCheckout(USER_A, gateway);
    const first = await onlyOrder(USER_A);
    await db
      .update(orders)
      .set({ expiresAt: sql`now() + make_interval(mins => 7)` })
      .where(eq(orders.id, first.id));
    const firstExpiry = (await orderById(first.id)).expiresAt;

    await db.delete(cartItems).where(eq(cartItems.userId, USER_A));
    await putInCart(USER_A, b, 1);
    const result = await startCheckout(USER_A, gateway);

    expect(result.ok).toBe(true);
    const [old, replacement] = await ordersOf(USER_A);
    expect(old).toMatchObject({ id: first.id, status: 'cancelled' });
    expect(replacement).toMatchObject({ status: 'pending', totalCents: 250_000 });
    expect(replacement?.expiresAt.getTime()).toBe(firstExpiry.getTime());
    expect(gateway.sessions.get(gateway.sessionFor(first.id))?.state).toBe('expired');
    expect(await stockOf(a)).toBe(5);
    expect(await stockOf(b)).toBe(4);
  });

  it('RT-02: recrear la orden varias veces no corre el vencimiento', async () => {
    const p = await makeProduct({ stock: 9 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 1);
    const gateway = fakeGateway();
    await startCheckout(USER_A, gateway);
    const original = (await onlyOrder(USER_A)).expiresAt.getTime();

    for (const qty of [2, 3, 4]) {
      await putInCart(USER_A, p, qty);
      expect((await startCheckout(USER_A, gateway)).ok).toBe(true);
    }

    const all = await ordersOf(USER_A);
    expect(all.filter((o) => o.status === 'pending')).toHaveLength(1);
    for (const order of all) expect(order.expiresAt.getTime()).toBe(original);
    expect(await stockOf(p)).toBe(5);
  });

  it('con un pago hecho o en curso en la sesión vieja: CONFLICT y nada cambia', async () => {
    const p = await makeProduct({ stock: 5 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 1);
    const gateway = fakeGateway();
    await startCheckout(USER_A, gateway);
    const order = await onlyOrder(USER_A);
    const session = gateway.sessions.get(gateway.sessionFor(order.id));
    if (session) session.state = 'complete';

    await putInCart(USER_A, p, 4);
    const result = await startCheckout(USER_A, gateway);

    expect(result).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(await onlyOrder(USER_A)).toMatchObject({ id: order.id, status: 'pending', totalCents: 150_000 });
    expect(await stockOf(p)).toBe(4);
  });

  it('si la sesión venció en la pasarela, el siguiente clic crea otra orden con el mismo vencimiento', async () => {
    const p = await makeProduct({ stock: 5 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 1);
    const gateway = fakeGateway();
    await startCheckout(USER_A, gateway);
    const first = await onlyOrder(USER_A);
    const session = gateway.sessions.get(gateway.sessionFor(first.id));
    if (session) session.state = 'expired';

    const result = await startCheckout(USER_A, gateway);

    expect(result.ok).toBe(true);
    const [old, replacement] = await ordersOf(USER_A);
    expect(old?.status).toBe('cancelled');
    expect(replacement).toMatchObject({ status: 'pending' });
    expect(replacement?.expiresAt.getTime()).toBe(first.expiresAt.getTime());
    expect(await stockOf(p)).toBe(4);
  });

  it('si la pasarela falla al crear la sesión, la orden queda reusable y el reintento no duplica', async () => {
    const p = await makeProduct({ stock: 5 });
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 1);
    const gateway = fakeGateway();
    gateway.failCreate = true;

    expect(await startCheckout(USER_A, gateway)).toMatchObject({
      ok: false,
      error: { code: 'PAYMENT_UNAVAILABLE' },
    });
    const order = await onlyOrder(USER_A);
    expect(order).toMatchObject({ status: 'pending', providerSessionId: null });

    gateway.failCreate = false;
    expect((await startCheckout(USER_A, gateway)).ok).toBe(true);
    expect(await onlyOrder(USER_A)).toMatchObject({ id: order.id, providerSessionId: `cs_test_${order.id}` });
    expect(await stockOf(p)).toBe(4);
  });

  it('rechaza una URL de checkout fuera del host de la pasarela', async () => {
    const p = await makeProduct();
    await makeProfile(USER_A);
    await putInCart(USER_A, p, 1);
    const gateway = fakeGateway();
    gateway.createSession = async (order) => ({
      ok: true,
      value: { providerSessionId: `cs_test_${order.orderId}`, checkoutUrl: 'https://checkout.stripe.com.evil.test/pay' },
    });
    expect(await startCheckout(USER_A, gateway)).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect((await onlyOrder(USER_A)).providerSessionId).toBeNull();
  });
});
