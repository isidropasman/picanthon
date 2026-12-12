import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { POST } from '@/app/api/webhooks/pagos/route';
import { db } from '@/db/client';
import { cartCoupons, cartItems, couponRedemptions, orderItems, orders, paymentEvents } from '@/db/schema';
import { releaseOrders, startCheckout } from '@/features/checkout/create-order';
import { handlePaymentWebhook } from '@/features/checkout/webhook';
import {
  applyCoupon,
  fakeGateway,
  makeCoupon,
  makeProduct,
  makeProfile,
  orderById,
  ordersOf,
  putInCart,
  redeemedCount,
  resetDb,
  sessionEvent,
  signed,
  stockOf,
  type FakeGateway,
} from './checkout-fixtures';

const USER_A = 'user_webhook_a';
const USER_B = 'user_webhook_b';

type Scenario = { gateway: FakeGateway; orderId: string; sessionId: string; productId: string; totalCents: number };

async function pendingOrder(userId = USER_A, gateway = fakeGateway()): Promise<Scenario> {
  const productId = await makeProduct({ stock: 5, priceCents: 200_000 });
  await makeProfile(userId);
  await putInCart(userId, productId, 2);
  const started = await startCheckout(userId, gateway);
  if (!started.ok) throw new Error(`startCheckout falló: ${started.error.code}`);
  const order = (await ordersOf(userId)).at(-1);
  if (!order?.providerSessionId) throw new Error('orden sin sesión');
  return { gateway, orderId: order.id, sessionId: order.providerSessionId, productId, totalCents: order.totalCents };
}

function paidEvent(s: Scenario, overrides: Partial<Parameters<typeof sessionEvent>[0]> = {}) {
  return sessionEvent({ sessionId: s.sessionId, orderId: s.orderId, amountTotal: s.totalCents, ...overrides });
}

async function expectUntouched(s: Scenario): Promise<void> {
  expect(await orderById(s.orderId)).toMatchObject({ status: 'pending', paidAt: null, providerPaymentId: null });
  expect(await stockOf(s.productId)).toBe(3);
}

beforeEach(resetDb);

describe('firma', () => {
  it('sin firma: 400, orden intacta y nada registrado', async () => {
    const s = await pendingOrder();
    const res = await handlePaymentWebhook(signed(paidEvent(s), { signature: null }), s.gateway);
    expect(res).toEqual({ status: 400, outcome: 'bad_signature' });
    await expectUntouched(s);
    expect(await db.select().from(paymentEvents)).toHaveLength(0);
  });

  it('firma inválida o hecha con otro secreto: 400 y orden intacta', async () => {
    const s = await pendingOrder();
    for (const input of [
      signed(paidEvent(s), { signature: 't=1,v1=00' }),
      signed(paidEvent(s), { signature: 'cualquier cosa' }),
      signed(paidEvent(s), { secret: 'whsec_del_atacante' }),
    ]) {
      expect(await handlePaymentWebhook(input, s.gateway)).toEqual({ status: 400, outcome: 'bad_signature' });
    }
    await expectUntouched(s);
    expect(await db.select().from(paymentEvents)).toHaveLength(0);
  });

  it('firma válida sobre otro cuerpo: 400', async () => {
    const s = await pendingOrder();
    const genuine = signed(paidEvent(s, { amountTotal: 1 }));
    const tampered = { ...genuine, rawBody: JSON.stringify(paidEvent(s)) };
    expect((await handlePaymentWebhook(tampered, s.gateway)).status).toBe(400);
    await expectUntouched(s);
  });

  it('firma con timestamp viejo (replay fuera de tolerancia): 400', async () => {
    const s = await pendingOrder();
    const old = signed(paidEvent(s), { timestamp: Math.floor(Date.now() / 1000) - 3600 });
    expect((await handlePaymentWebhook(old, s.gateway)).status).toBe(400);
    await expectUntouched(s);
  });

  it('sin secreto de webhook configurado se rechaza todo, aun con firma bien formada', async () => {
    const s = await pendingOrder();
    const unconfigured = fakeGateway('');
    expect((await handlePaymentWebhook(signed(paidEvent(s)), unconfigured)).status).toBe(400);
    expect((await handlePaymentWebhook(signed(paidEvent(s), { signature: null }), unconfigured)).status).toBe(400);
    await expectUntouched(s);
  });

  it('el route handler responde 400 sin detalles a un POST sin firma o demasiado grande', async () => {
    const s = await pendingOrder();
    const plain = await POST(
      new Request('http://localhost:3000/api/webhooks/pagos', {
        method: 'POST',
        body: JSON.stringify({ status: 'paid', order_id: s.orderId }),
      }),
    );
    expect(plain.status).toBe(400);
    expect(await plain.json()).toEqual({ error: 'invalid' });

    const forged = await POST(
      new Request(`http://localhost:3000/api/webhooks/pagos?order=${s.orderId}`, {
        method: 'POST',
        headers: { 'stripe-signature': 't=1,v1=00', cookie: `order_id=${s.orderId}` },
        body: JSON.stringify(paidEvent(s)),
      }),
    );
    expect(forged.status).toBe(400);
    expect(await forged.json()).toEqual({ error: 'invalid' });

    const huge = await POST(
      new Request('http://localhost:3000/api/webhooks/pagos', { method: 'POST', body: 'x'.repeat(300_000) }),
    );
    expect(huge.status).toBe(400);
    await expectUntouched(s);
  });
});

describe('invariante de pago', () => {
  it('evento válido: la orden pasa a paid, sin tocar stock, y se limpian solo las líneas compradas', async () => {
    const s = await pendingOrder();
    const extra = await makeProduct();
    await putInCart(USER_A, extra, 1);

    const res = await handlePaymentWebhook(signed(paidEvent(s, { paymentIntent: 'pi_ok' })), s.gateway);

    expect(res).toEqual({ status: 200, outcome: 'applied' });
    const order = await orderById(s.orderId);
    expect(order).toMatchObject({ status: 'paid', providerPaymentId: 'pi_ok', totalCents: 400_000 });
    expect(order.paidAt).not.toBeNull();
    expect(await stockOf(s.productId)).toBe(3);
    // P.6: lo agregado después de iniciar el pago no entra en la orden y sigue en el carrito.
    expect(await db.select().from(orderItems).where(eq(orderItems.orderId, s.orderId))).toHaveLength(1);
    const cart = await db.select().from(cartItems).where(eq(cartItems.userId, USER_A));
    expect(cart.map((line) => line.productId)).toEqual([extra]);
    expect(await db.select().from(paymentEvents)).toMatchObject([
      { outcome: 'applied', orderId: s.orderId, providerPaymentId: 'pi_ok', provider: 'stripe' },
    ]);
  });

  it.each([
    ['monto menor', { amountTotal: 100 }, 'amount_mismatch'],
    ['monto mayor', { amountTotal: 400_001 }, 'amount_mismatch'],
    ['otra moneda con el mismo número', { currency: 'usd' }, 'currency_mismatch'],
    ['session id distinto al guardado', { sessionId: 'cs_test_de_otro' }, 'order_not_found'],
    ['client_reference_id de otra orden', { orderId: '6f1c1f0e-3a55-4d0e-9d4e-0d3c6f0a9b11' }, 'order_mismatch'],
    ['metadata.order_id distinto', { metadataOrderId: '6f1c1f0e-3a55-4d0e-9d4e-0d3c6f0a9b11' }, 'order_mismatch'],
    ['payment_status unpaid', { paymentStatus: 'unpaid' }, 'not_paid'],
    ['payment_status no_payment_required', { paymentStatus: 'no_payment_required' }, 'not_paid'],
    ['sin payment_intent', { paymentIntent: null }, 'not_paid'],
    ['livemode true', { livemode: true }, 'wrong_account'],
    ['evento de otra cuenta', { account: 'acct_ajena' }, 'wrong_account'],
  ] as const)('%s: no paga', async (_name, overrides, outcome) => {
    const s = await pendingOrder();
    const res = await handlePaymentWebhook(signed(paidEvent(s, overrides)), s.gateway);
    expect(res).toEqual({ status: 200, outcome });
    await expectUntouched(s);
    expect(await db.select().from(paymentEvents)).toMatchObject([{ outcome }]);
  });

  it('evento válido para una orden inexistente no crea ni paga nada', async () => {
    const gateway = fakeGateway();
    const event = sessionEvent({
      sessionId: 'cs_test_fantasma',
      orderId: '6f1c1f0e-3a55-4d0e-9d4e-0d3c6f0a9b11',
      amountTotal: 100_000,
    });
    expect(await handlePaymentWebhook(signed(event), gateway)).toEqual({ status: 200, outcome: 'order_not_found' });
    expect(await db.select().from(orders)).toHaveLength(0);
  });

  it('replay del mismo evento: una sola acreditación, stock y cupón sin cambios', async () => {
    const gateway = fakeGateway();
    const coupon = await makeCoupon({ maxRedemptions: 5 });
    const productId = await makeProduct({ stock: 5, priceCents: 200_000 });
    await makeProfile(USER_A);
    await putInCart(USER_A, productId, 2);
    await applyCoupon(USER_A, coupon);
    await startCheckout(USER_A, gateway);
    const [order] = await ordersOf(USER_A);
    if (!order?.providerSessionId) throw new Error('orden sin sesión');
    const event = sessionEvent({
      eventId: 'evt_replay',
      sessionId: order.providerSessionId,
      orderId: order.id,
      amountTotal: order.totalCents,
      paymentIntent: 'pi_replay',
    });

    const first = await handlePaymentWebhook(signed(event), gateway);
    const paidAt = (await orderById(order.id)).paidAt;
    const replays = await Promise.all([
      handlePaymentWebhook(signed(event), gateway),
      handlePaymentWebhook(signed(event), gateway),
      handlePaymentWebhook(signed(event), gateway),
    ]);

    expect(first.outcome).toBe('applied');
    expect(replays.map((r) => [r.status, r.outcome])).toEqual(Array(3).fill([200, 'duplicate']));
    expect(await orderById(order.id)).toMatchObject({ status: 'paid', paidAt, providerPaymentId: 'pi_replay' });
    expect(await stockOf(productId)).toBe(3);
    expect(await redeemedCount(coupon)).toBe(1);
    expect(await db.select().from(couponRedemptions)).toHaveLength(1);
    expect(await db.select().from(paymentEvents)).toHaveLength(1);
    expect(await db.select().from(cartCoupons)).toHaveLength(0);
  });

  it('el mismo evento entregado dos veces a la vez acredita una sola vez', async () => {
    const s = await pendingOrder();
    const event = paidEvent(s, { eventId: 'evt_concurrente' });
    const results = await Promise.all([
      handlePaymentWebhook(signed(event), s.gateway),
      handlePaymentWebhook(signed(event), s.gateway),
    ]);
    expect(results.map((r) => r.outcome).sort()).toEqual(['applied', 'duplicate']);
    expect(await db.select().from(paymentEvents)).toHaveLength(1);
    expect(await stockOf(s.productId)).toBe(3);
  });

  it('otro evento con el mismo pago sobre la orden ya paga: already_applied', async () => {
    const s = await pendingOrder();
    await handlePaymentWebhook(signed(paidEvent(s, { paymentIntent: 'pi_1' })), s.gateway);
    const again = await handlePaymentWebhook(
      signed(paidEvent(s, { paymentIntent: 'pi_1', type: 'checkout.session.async_payment_succeeded' })),
      s.gateway,
    );
    expect(again).toEqual({ status: 200, outcome: 'already_applied' });
    expect((await orderById(s.orderId)).status).toBe('paid');
  });

  it('un pago ya usado en otra orden no acredita una segunda', async () => {
    const gateway = fakeGateway();
    const a = await pendingOrder(USER_A, gateway);
    const b = await pendingOrder(USER_B, gateway);
    await handlePaymentWebhook(signed(paidEvent(a, { paymentIntent: 'pi_compartido' })), gateway);

    const res = await handlePaymentWebhook(signed(paidEvent(b, { paymentIntent: 'pi_compartido' })), gateway);

    expect(res).toEqual({ status: 200, outcome: 'payment_reused' });
    expect((await orderById(a.orderId)).status).toBe('paid');
    expect(await orderById(b.orderId)).toMatchObject({ status: 'pending', providerPaymentId: null });
  });

  it('pago que llega con expires_at pasado pero la orden todavía pending: se acepta', async () => {
    const s = await pendingOrder();
    await db.update(orders).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(orders.id, s.orderId));
    expect((await handlePaymentWebhook(signed(paidEvent(s)), s.gateway)).outcome).toBe('applied');
  });
});

describe('máquina de estados', () => {
  it.each(['cancelled', 'expired'] as const)('una orden %s no pasa a paid aunque llegue un pago válido', async (to) => {
    const s = await pendingOrder();
    await db.transaction((tx) => releaseOrders(tx, [s.orderId], to));
    expect(await stockOf(s.productId)).toBe(5);

    const res = await handlePaymentWebhook(signed(paidEvent(s)), s.gateway);

    expect(res).toEqual({ status: 200, outcome: 'order_not_pending' });
    expect(await orderById(s.orderId)).toMatchObject({ status: to, paidAt: null, providerPaymentId: null });
    expect(await stockOf(s.productId)).toBe(5);
  });

  it('pago y expiración en paralelo sobre la misma orden: gana uno solo y el stock queda consistente', async () => {
    const s = await pendingOrder();
    const [paid, released] = await Promise.all([
      handlePaymentWebhook(signed(paidEvent(s)), s.gateway),
      db.transaction((tx) => releaseOrders(tx, [s.orderId], 'expired')),
    ]);
    const order = await orderById(s.orderId);
    if (paid.outcome === 'applied') {
      expect(released).toEqual([]);
      expect(order.status).toBe('paid');
      expect(await stockOf(s.productId)).toBe(3);
    } else {
      expect(paid.outcome).toBe('order_not_pending');
      expect(released).toEqual([s.orderId]);
      expect(order.status).toBe('expired');
      expect(await stockOf(s.productId)).toBe(5);
    }
  });

  it('checkout.session.expired libera stock y cupón una sola vez', async () => {
    const gateway = fakeGateway();
    const coupon = await makeCoupon({ maxRedemptions: 1 });
    const productId = await makeProduct({ stock: 5, priceCents: 200_000 });
    await makeProfile(USER_A);
    await putInCart(USER_A, productId, 2);
    await applyCoupon(USER_A, coupon);
    await startCheckout(USER_A, gateway);
    const [order] = await ordersOf(USER_A);
    if (!order?.providerSessionId) throw new Error('orden sin sesión');
    const event = sessionEvent({
      type: 'checkout.session.expired',
      eventId: 'evt_expired',
      sessionId: order.providerSessionId,
      orderId: order.id,
      amountTotal: order.totalCents,
    });

    const first = await handlePaymentWebhook(signed(event), gateway);
    const second = await handlePaymentWebhook(signed(event), gateway);

    expect(first).toEqual({ status: 200, outcome: 'session_expired_applied' });
    expect(second.outcome).toBe('duplicate');
    expect((await orderById(order.id)).status).toBe('expired');
    expect(await stockOf(productId)).toBe(5);
    expect(await redeemedCount(coupon)).toBe(0);
  });

  it('un tipo de evento que no manejamos se ignora con 200', async () => {
    const s = await pendingOrder();
    const event = { ...paidEvent(s), type: 'payment_intent.succeeded' };
    expect(await handlePaymentWebhook(signed(event), s.gateway)).toEqual({ status: 200, outcome: 'ignored' });
    await expectUntouched(s);
  });

  it('una excepción dentro de la transacción responde 500 y no deja el evento registrado', async () => {
    const s = await pendingOrder();
    const event = paidEvent(s, { eventId: 'evt_rollback' });
    await db.execute(sql`
      create function fail_paid() returns trigger language plpgsql as $$
      begin
        if new.status = 'paid' then raise exception 'fallo simulado'; end if;
        return new;
      end $$
    `);
    await db.execute(sql`create trigger fail_paid before update on orders for each row execute function fail_paid()`);
    try {
      const res = await handlePaymentWebhook(signed(event), s.gateway);
      expect(res).toEqual({ status: 500, outcome: 'internal_error' });
      expect(await db.select().from(paymentEvents)).toHaveLength(0);
      await expectUntouched(s);
    } finally {
      await db.execute(sql`drop trigger fail_paid on orders`);
      await db.execute(sql`drop function fail_paid()`);
    }
    // El evento no quedó marcado como procesado: el reintento de la pasarela se aplica.
    expect((await handlePaymentWebhook(signed(event), s.gateway)).outcome).toBe('applied');
  });
});
