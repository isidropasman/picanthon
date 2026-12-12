import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/client';
import { cartCoupons, couponRedemptions, coupons, orders, products, type ProductCategory } from '@/db/schema';
import { seedCoupons, SEED_COUPONS } from '@/db/seeds/coupons';
import {
  addItem,
  applyCouponToCart,
  computeCartTotals,
  reconcileCart,
  removeCouponFromCart,
  removeItem,
  setItemQty,
} from '@/features/cart/dal';
import { consumeCoupon, releaseCoupon, validateCouponForCart } from '@/features/coupons/dal';
import { evaluateCoupon, normalizeCouponCode, type CouponRow } from '@/features/coupons/rules';
import { applyCouponSchema, removeCouponSchema } from '@/features/coupons/schemas';
import { appError } from '@/lib/errors';
import { MIN_CHARGE_CENTS } from '@/lib/money';

const USER_A = 'user_coupon_a';
const USER_B = 'user_coupon_b';
const FUTURE = new Date(Date.now() + 86_400_000);
const PAST = new Date(Date.now() - 86_400_000);
const INVALID = { ok: false, error: appError('COUPON_INVALID') };

type CouponInput = Partial<typeof coupons.$inferInsert> & { code: string };

async function makeCoupon(input: CouponInput): Promise<string> {
  const [row] = await db
    .insert(coupons)
    .values({ type: 'percent', value: 10, maxRedemptions: 1000, expiresAt: FUTURE, ...input })
    .returning({ id: coupons.id });
  return row.id;
}

async function makeProduct(priceCents: number, category: ProductCategory = 'picante', stock = 10): Promise<string> {
  const [row] = await db
    .insert(products)
    .values({
      name: `Agente ${randomUUID().slice(0, 8)}`,
      description: 'Agente de prueba',
      priceCents,
      stock,
      category,
      imageUrl: '/products/test.webp',
      status: 'published',
    })
    .returning({ id: products.id });
  return row.id;
}

async function makeOrder(userId: string, status: 'pending' | 'paid' | 'cancelled' = 'pending'): Promise<string> {
  const [row] = await db
    .insert(orders)
    .values({
      userId,
      status,
      currency: 'ARS',
      subtotalCents: 500_000,
      totalCents: 500_000,
      shippingAddress: { fullName: 'A', street: 'Calle 1', city: 'CABA', province: 'CABA', postalCode: '1000' },
      provider: 'stripe',
      expiresAt: FUTURE,
      ...(status === 'paid' ? { paidAt: new Date(), providerPaymentId: `pay_${randomUUID()}` } : {}),
    })
    .returning({ id: orders.id });
  return row.id;
}

async function fillCart(userId: string, priceCents = 500_000, qty = 1, category: ProductCategory = 'picante') {
  const productId = await makeProduct(priceCents, category);
  const result = await addItem(userId, { productId, qty });
  if (!result.ok) throw new Error('no se pudo armar el carrito');
  return productId;
}

async function couponRow(id: string): Promise<CouponRow> {
  const [row] = await db.select().from(coupons).where(eq(coupons.id, id));
  return row;
}

async function appliedCouponId(userId: string): Promise<string | null> {
  const rows = await db.select().from(cartCoupons).where(eq(cartCoupons.userId, userId));
  return rows[0]?.couponId ?? null;
}

beforeEach(async () => {
  await db.execute(
    sql`truncate table coupon_redemptions, order_items, orders, cart_coupons, cart_items, coupons, reviews, products cascade`,
  );
});

describe('schemas de cupón', () => {
  it('solo acepta code', () => {
    expect(applyCouponSchema.safeParse({ code: 'PICANTE10' }).success).toBe(true);
    for (const extra of ['discount', 'total', 'price', 'userId', 'couponId']) {
      expect(applyCouponSchema.safeParse({ code: 'PICANTE10', [extra]: 50 }).success).toBe(false);
    }
    for (const code of ['', 'X'.repeat(65), 10, null, ['PICANTE10'], { code: 'PICANTE10' }]) {
      expect(applyCouponSchema.safeParse({ code }).success).toBe(false);
    }
    expect(removeCouponSchema.safeParse({}).success).toBe(true);
    expect(removeCouponSchema.safeParse({ userId: USER_B }).success).toBe(false);
  });
});

describe('normalizeCouponCode', () => {
  it.each(['save10', ' SAVE10 ', 'ＳＡＶＥ１０', 'Save10\n'])('%j → SAVE10', (raw) => {
    expect(normalizeCouponCode(raw)).toBe('SAVE10');
  });

  it.each([
    'sıve10',
    'ЅАVE10',
    'SA​VE10',
    'SAVE 10',
    'ABC',
    'A'.repeat(41),
    "SAVE10' OR 1=1",
    '<script>alert(1)</script>',
    '',
  ])('%j → null', (raw) => {
    expect(normalizeCouponCode(raw)).toBeNull();
  });
});

describe('evaluateCoupon', () => {
  const base: CouponRow = {
    id: randomUUID(),
    code: 'BASE10',
    type: 'percent',
    value: 10,
    minSubtotalCents: 0,
    category: null,
    maxRedemptions: 5,
    redeemedCount: 0,
    expiresAt: FUTURE,
    active: true,
    createdAt: new Date(),
  };
  const lines = [
    { category: 'picante' as const, lineTotalCents: 300_000 },
    { category: 'faraday' as const, lineTotalCents: 200_000 },
  ];
  const ctx = { now: new Date(), lines, usedByUser: false, heldByOwnPending: false };

  it('acepta y calcula la base elegible', () => {
    expect(evaluateCoupon(base, ctx)).toEqual({
      ok: true,
      value: { couponId: base.id, code: 'BASE10', type: 'percent', value: 10, eligibleSubtotalCents: 500_000 },
    });
    const scoped = evaluateCoupon({ ...base, category: 'faraday' }, ctx);
    expect(scoped.ok && scoped.value.eligibleSubtotalCents).toBe(200_000);
  });

  it('un motivo por regla', () => {
    expect(evaluateCoupon({ ...base, active: false }, ctx)).toEqual({ ok: false, error: 'inactive' });
    expect(evaluateCoupon({ ...base, expiresAt: PAST }, ctx)).toEqual({ ok: false, error: 'expired' });
    expect(evaluateCoupon({ ...base, expiresAt: ctx.now }, ctx)).toEqual({ ok: false, error: 'expired' });
    expect(evaluateCoupon(base, { ...ctx, usedByUser: true })).toEqual({ ok: false, error: 'already_used' });
    expect(evaluateCoupon({ ...base, redeemedCount: 5 }, ctx)).toEqual({ ok: false, error: 'exhausted' });
    expect(evaluateCoupon({ ...base, category: 'fardo' }, ctx)).toEqual({ ok: false, error: 'out_of_scope' });
    expect(evaluateCoupon(base, { ...ctx, lines: [] })).toEqual({ ok: false, error: 'out_of_scope' });
    expect(evaluateCoupon({ ...base, category: 'faraday', minSubtotalCents: 200_001 }, ctx)).toEqual({
      ok: false,
      error: 'below_minimum',
    });
  });

  it('respeta la precedencia y la retención de la orden pendiente propia', () => {
    const everythingWrong = { ...base, active: false, expiresAt: PAST, redeemedCount: 5, category: 'fardo' as const };
    expect(evaluateCoupon(everythingWrong, { ...ctx, usedByUser: true })).toEqual({ ok: false, error: 'inactive' });
    expect(evaluateCoupon({ ...everythingWrong, active: true }, { ...ctx, usedByUser: true })).toEqual({
      ok: false,
      error: 'expired',
    });
    expect(evaluateCoupon({ ...base, redeemedCount: 5 }, { ...ctx, heldByOwnPending: true }).ok).toBe(true);
  });
});

describe('applyCouponToCart', () => {
  it('aplica un cupón válido con aritmética entera', async () => {
    await makeCoupon({ code: 'PICANTE10' });
    const productId = await makeProduct(199_999);
    await addItem(USER_A, { productId, qty: 3 });

    const result = await applyCouponToCart(USER_A, ' picante10 ');
    expect(result).toMatchObject({
      ok: true,
      value: { couponCode: 'PICANTE10', subtotalCents: 599_997, discountCents: 59_999, totalCents: 539_998 },
    });
    const totals = await computeCartTotals(USER_A);
    expect(totals).toMatchObject({ subtotalCents: 599_997, discountCents: 59_999, totalCents: 539_998 });
    expect(totals.coupon?.code).toBe('PICANTE10');
    for (const amount of [totals.subtotalCents, totals.discountCents, totals.totalCents]) {
      expect(Number.isSafeInteger(amount)).toBe(true);
    }
  });

  it('todo rechazo devuelve exactamente el mismo error', async () => {
    await makeCoupon({ code: 'VENCIDO', expiresAt: PAST });
    await makeCoupon({ code: 'AGOTADO', maxRedemptions: 1, redeemedCount: 1 });
    await makeCoupon({ code: 'INACTIVO', active: false });
    await makeCoupon({ code: 'FARADAY20', value: 20, category: 'faraday' });
    await makeCoupon({ code: 'BIENVENIDA', type: 'fixed', value: 20_000, minSubtotalCents: 900_000 });
    const usedId = await makeCoupon({ code: 'YAUSADO' });
    await db.insert(couponRedemptions).values({ couponId: usedId, userId: USER_A, orderId: await makeOrder(USER_A, 'paid') });
    await fillCart(USER_A);

    const attempts = ['NOEXISTE', 'VENCIDO', 'AGOTADO', 'INACTIVO', 'FARADAY20', 'BIENVENIDA', 'YAUSADO', 'x', "' OR 1=1 --", '<script>alert(1)</script>'];
    const serialized = new Set<string>();
    for (const code of attempts) {
      const result = await applyCouponToCart(USER_A, code);
      expect(result).toEqual(INVALID);
      serialized.add(JSON.stringify(result));
    }
    expect(serialized.size).toBe(1);
    expect(await appliedCouponId(USER_A)).toBeNull();
    expect((await computeCartTotals(USER_A)).discountCents).toBe(0);
  });

  it('carrito vacío no admite cupón', async () => {
    await makeCoupon({ code: 'PICANTE10' });
    expect(await applyCouponToCart(USER_A, 'PICANTE10')).toEqual(INVALID);
    expect(await appliedCouponId(USER_A)).toBeNull();
  });

  it('un solo cupón por carrito: ni otro ni el mismo dos veces', async () => {
    const first = await makeCoupon({ code: 'PICANTE10' });
    await makeCoupon({ code: 'OTRO50', value: 50 });
    await fillCart(USER_A);

    expect((await applyCouponToCart(USER_A, 'PICANTE10')).ok).toBe(true);
    expect(await applyCouponToCart(USER_A, 'OTRO50')).toEqual(INVALID);
    expect(await applyCouponToCart(USER_A, 'PICANTE10')).toEqual(INVALID);

    expect(await appliedCouponId(USER_A)).toBe(first);
    expect(await computeCartTotals(USER_A)).toMatchObject({ discountCents: 50_000, totalCents: 450_000 });
  });

  it('20 aplicaciones en paralelo dejan un solo cupón', async () => {
    await makeCoupon({ code: 'PICANTE10' });
    await makeCoupon({ code: 'OTRO50', value: 50 });
    await fillCart(USER_A);
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => applyCouponToCart(USER_A, i % 2 === 0 ? 'PICANTE10' : 'OTRO50')),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await db.select().from(cartCoupons).where(eq(cartCoupons.userId, USER_A))).toHaveLength(1);
  });

  it('el cupón de un usuario no aparece en el carrito de otro', async () => {
    await makeCoupon({ code: 'PICANTE10' });
    await fillCart(USER_A);
    await fillCart(USER_B);
    await applyCouponToCart(USER_A, 'PICANTE10');
    expect((await computeCartTotals(USER_B)).discountCents).toBe(0);
    await removeCouponFromCart(USER_B);
    expect((await computeCartTotals(USER_A)).discountCents).toBe(50_000);
  });

  it('quitar el cupón es idempotente y devuelve el total sin descuento', async () => {
    await makeCoupon({ code: 'PICANTE10' });
    await fillCart(USER_A);
    await applyCouponToCart(USER_A, 'PICANTE10');
    const removed = await removeCouponFromCart(USER_A);
    expect(removed).toMatchObject({ ok: true, value: { couponCode: null, discountCents: 0, totalCents: 500_000 } });
    expect((await removeCouponFromCart(USER_A)).ok).toBe(true);
  });
});

describe('alcance, mínimo y reevaluación', () => {
  it('el cupón por categoría descuenta solo sobre esa categoría', async () => {
    await makeCoupon({ code: 'FARADAY20', value: 20, category: 'faraday' });
    await fillCart(USER_A, 300_000, 1, 'faraday');
    await fillCart(USER_A, 500_000, 1, 'picante');
    const result = await applyCouponToCart(USER_A, 'FARADAY20');
    expect(result).toMatchObject({
      ok: true,
      value: { subtotalCents: 800_000, discountCents: 60_000, totalCents: 740_000 },
    });
  });

  it('quitar ítems hasta salir de la categoría o del mínimo saca el cupón', async () => {
    await makeCoupon({ code: 'FARADAY20', value: 20, category: 'faraday' });
    const faraday = await fillCart(USER_A, 300_000, 1, 'faraday');
    await fillCart(USER_A, 500_000, 1, 'picante');
    await applyCouponToCart(USER_A, 'FARADAY20');

    const afterRemove = await removeItem(USER_A, { productId: faraday });
    expect(afterRemove).toMatchObject({
      ok: true,
      value: { couponCode: null, discountCents: 0, totalCents: 500_000, notices: [{ kind: 'coupon_removed' }] },
    });
    expect(await appliedCouponId(USER_A)).toBeNull();

    await makeCoupon({ code: 'MINIMO', type: 'fixed', value: 20_000, minSubtotalCents: 600_000 });
    const productId = await fillCart(USER_B, 300_000, 2);
    expect((await applyCouponToCart(USER_B, 'MINIMO')).ok).toBe(true);
    const lowered = await setItemQty(USER_B, { productId, qty: 1 });
    expect(lowered).toMatchObject({ ok: true, value: { couponCode: null, discountCents: 0, totalCents: 300_000 } });
    expect(await appliedCouponId(USER_B)).toBeNull();
  });

  it('un cupón que vence después de aplicado deja de descontar en la lectura', async () => {
    const id = await makeCoupon({ code: 'PICANTE10' });
    await fillCart(USER_A);
    await applyCouponToCart(USER_A, 'PICANTE10');
    await db.update(coupons).set({ expiresAt: PAST }).where(eq(coupons.id, id));

    const read = await computeCartTotals(USER_A);
    expect(read).toMatchObject({ coupon: null, discountCents: 0, totalCents: 500_000 });
    expect(read.notices).toEqual([{ kind: 'coupon_removed' }]);
    expect(await appliedCouponId(USER_A)).toBe(id);

    await db.transaction((tx) => reconcileCart(USER_A, tx));
    expect(await appliedCouponId(USER_A)).toBeNull();
  });
});

describe('recorte del descuento', () => {
  it('100% y fijo gigante dejan el total en el mínimo cobrable, nunca en cero', async () => {
    await makeCoupon({ code: 'TODO100', value: 100 });
    await makeCoupon({ code: 'FIJOGIGANTE', type: 'fixed', value: 2_000_000_000 });
    await fillCart(USER_A, 500_000, 2);
    await fillCart(USER_B, 500_000, 2);

    const full = await applyCouponToCart(USER_A, 'TODO100');
    expect(full).toMatchObject({
      ok: true,
      value: { subtotalCents: 1_000_000, discountCents: 1_000_000 - MIN_CHARGE_CENTS, totalCents: MIN_CHARGE_CENTS },
    });
    const giant = await applyCouponToCart(USER_B, 'FIJOGIGANTE');
    expect(giant).toMatchObject({ ok: true, value: { totalCents: MIN_CHARGE_CENTS } });
    expect(MIN_CHARGE_CENTS).toBeGreaterThan(0);
  });

  it('con subtotal por debajo del mínimo cobrable no hay descuento', async () => {
    await makeCoupon({ code: 'TODO100', value: 100 });
    await fillCart(USER_A, MIN_CHARGE_CENTS - 1, 1);
    expect(await applyCouponToCart(USER_A, 'TODO100')).toMatchObject({
      ok: true,
      value: { discountCents: 0, totalCents: MIN_CHARGE_CENTS - 1 },
    });
  });

  it('la base rechaza porcentajes mayores a 100 y códigos sin normalizar', async () => {
    await expect(makeCoupon({ code: 'ROTO150', value: 150 })).rejects.toThrow();
    await expect(makeCoupon({ code: 'minuscula' })).rejects.toThrow();
    await expect(makeCoupon({ code: 'NEGATIVO', value: -10 })).rejects.toThrow();
  });
});

describe('uso previo y orden pendiente propia', () => {
  it('cupón de un uso retenido por la orden pendiente propia sigue válido; por la de otro, no', async () => {
    const id = await makeCoupon({ code: 'UNICO', type: 'fixed', value: 50_000, maxRedemptions: 1, redeemedCount: 1 });
    await db.insert(couponRedemptions).values({ couponId: id, userId: USER_A, orderId: await makeOrder(USER_A) });
    await fillCart(USER_A);
    await fillCart(USER_B);

    expect(await applyCouponToCart(USER_B, 'UNICO')).toEqual(INVALID);
    expect(await applyCouponToCart(USER_A, 'UNICO')).toMatchObject({ ok: true, value: { discountCents: 50_000 } });
  });
});

describe('validateCouponForCart', () => {
  it('solo lee y devuelve los términos con la base elegible', async () => {
    const id = await makeCoupon({ code: 'FARADAY20', value: 20, category: 'faraday' });
    const lines = [
      { category: 'faraday' as const, lineTotalCents: 300_000 },
      { category: 'picante' as const, lineTotalCents: 500_000 },
    ];
    const valid = await db.transaction((tx) =>
      validateCouponForCart(tx, { userId: USER_A, couponId: id, lines, subtotalCents: 800_000 }),
    );
    expect(valid).toEqual({ ok: true, value: { id, type: 'percent', value: 20, eligibleSubtotalCents: 300_000 } });
    expect((await couponRow(id)).redeemedCount).toBe(0);
    expect(await db.select().from(couponRedemptions)).toEqual([]);

    const outOfScope = await db.transaction((tx) =>
      validateCouponForCart(tx, { userId: USER_A, couponId: id, lines: lines.slice(1), subtotalCents: 500_000 }),
    );
    expect(outOfScope).toEqual(INVALID);
    const missing = await db.transaction((tx) =>
      validateCouponForCart(tx, { userId: USER_A, couponId: randomUUID(), lines, subtotalCents: 800_000 }),
    );
    expect(missing).toEqual(INVALID);
  });
});

describe('consumeCoupon y releaseCoupon', () => {
  const consume = (userId: string, couponId: string, orderId: string) =>
    db.transaction(async (tx) => {
      const result = await consumeCoupon(userId, tx, { couponId, orderId });
      // Mismo contrato que createOrder: un rechazo revierte la transacción entera.
      if (!result.ok) tx.rollback();
      return result;
    }).catch(() => ({ ok: false as const }));

  it('20 usuarios en paralelo sobre un cupón de un uso: gana uno solo', async () => {
    const id = await makeCoupon({ code: 'UNICO', type: 'fixed', value: 50_000, maxRedemptions: 1 });
    const users = Array.from({ length: 20 }, (_, i) => `user_race_${i}`);
    const orderIds = await Promise.all(users.map((u) => makeOrder(u)));
    const results = await Promise.all(users.map((u, i) => consume(u, id, orderIds[i])));

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await couponRow(id)).redeemedCount).toBe(1);
    expect(await db.select().from(couponRedemptions)).toHaveLength(1);
  });

  it('el mismo usuario 20 veces en paralelo sobre un cupón de 1000 usos: una sola redención', async () => {
    const id = await makeCoupon({ code: 'PICANTE10' });
    const orderIds: string[] = [];
    for (let i = 0; i < 20; i += 1) orderIds.push(await makeOrder(USER_A, 'cancelled'));
    const results = await Promise.all(orderIds.map((orderId) => consume(USER_A, id, orderId)));

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await couponRow(id)).redeemedCount).toBe(1);
    expect(await db.select().from(couponRedemptions)).toHaveLength(1);
  });

  it('informa already_used y exhausted', async () => {
    const id = await makeCoupon({ code: 'UNICO', maxRedemptions: 1 });
    const orderA = await makeOrder(USER_A, 'paid');
    expect(await db.transaction((tx) => consumeCoupon(USER_A, tx, { couponId: id, orderId: orderA }))).toEqual({
      ok: true,
      value: undefined,
    });
    const again = await db.transaction((tx) =>
      consumeCoupon(USER_A, tx, { couponId: id, orderId: orderA }),
    );
    expect(again).toEqual({ ok: false, error: 'already_used' });

    await fillCart(USER_A);
    expect(await applyCouponToCart(USER_A, 'UNICO')).toEqual(INVALID);

    const expired = await makeCoupon({ code: 'VENCIDO', expiresAt: PAST });
    const orderB = await makeOrder(USER_B);
    const late = await db
      .transaction(async (tx) => {
        const result = await consumeCoupon(USER_B, tx, { couponId: expired, orderId: orderB });
        expect(result).toEqual({ ok: false, error: 'exhausted' });
        tx.rollback();
      })
      .catch(() => 'rolled-back');
    expect(late).toBe('rolled-back');
    expect(await db.select().from(couponRedemptions).where(eq(couponRedemptions.couponId, expired))).toEqual([]);
  });

  it('liberar devuelve el uso una sola vez y permite reusar el cupón', async () => {
    const id = await makeCoupon({ code: 'UNICO', maxRedemptions: 1 });
    const orderId = await makeOrder(USER_A);
    await db.transaction((tx) => consumeCoupon(USER_A, tx, { couponId: id, orderId }));
    expect((await couponRow(id)).redeemedCount).toBe(1);

    await db.transaction((tx) => releaseCoupon(tx, { orderId }));
    await db.transaction((tx) => releaseCoupon(tx, { orderId }));
    expect((await couponRow(id)).redeemedCount).toBe(0);
    expect(await db.select().from(couponRedemptions)).toEqual([]);

    const retry = await makeOrder(USER_A, 'cancelled');
    expect((await db.transaction((tx) => consumeCoupon(USER_A, tx, { couponId: id, orderId: retry }))).ok).toBe(true);
  });
});

describe('seedCoupons', () => {
  it('es idempotente, no pisa usos y deja los cupones de demo', async () => {
    delete process.env.SEED_COUPON_UNICO;
    expect(await seedCoupons(db)).toBe(SEED_COUPONS.length);
    await db.update(coupons).set({ redeemedCount: 7 }).where(eq(coupons.code, 'PICANTE10'));
    expect(await seedCoupons(db)).toBe(SEED_COUPONS.length);

    const rows = await db.select().from(coupons);
    expect(rows.map((r) => r.code).sort()).toEqual(['BIENVENIDA', 'FARADAY20', 'PICANTE10', 'VENCIDO']);
    expect(rows.find((r) => r.code === 'PICANTE10')?.redeemedCount).toBe(7);
    expect(rows.find((r) => r.code === 'FARADAY20')?.category).toBe('faraday');

    await fillCart(USER_A, 30_000_000, 1, 'faraday');
    expect(await applyCouponToCart(USER_A, 'VENCIDO')).toEqual(INVALID);
    expect(await applyCouponToCart(USER_A, 'UNICO')).toEqual(INVALID);
    expect(await applyCouponToCart(USER_A, 'FARADAY20')).toMatchObject({
      ok: true,
      value: { discountCents: 6_000_000, totalCents: 24_000_000 },
    });
  });

  it('el cupón de un solo uso solo existe si su código viene por entorno', async () => {
    process.env.SEED_COUPON_UNICO = 'unico-7k2m9qxd';
    try {
      expect(await seedCoupons(db)).toBe(SEED_COUPONS.length + 1);
      const [row] = await db.select().from(coupons).where(eq(coupons.code, 'UNICO-7K2M9QXD'));
      expect(row).toMatchObject({ maxRedemptions: 1, redeemedCount: 0, type: 'fixed' });
      process.env.SEED_COUPON_UNICO = 'con espacios';
      await expect(seedCoupons(db)).rejects.toThrow();
    } finally {
      delete process.env.SEED_COUPON_UNICO;
    }
  });
});
