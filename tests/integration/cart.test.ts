import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/client';
import { cartItems, orderItems, orders, products, type ProductCategory } from '@/db/schema';
import {
  addItem,
  clearCart,
  computeCartTotals,
  reconcileCart,
  removeItem,
  setItemQty,
} from '@/features/cart/dal';
import { toCartDto } from '@/features/cart/dto';
import { addCartItemSchema, removeCartItemSchema, setCartItemQtySchema } from '@/features/cart/schemas';
import { MAX_CART_LINES, MAX_QTY_PER_LINE } from '@/lib/money';

const USER_A = 'user_cart_a';
const USER_B = 'user_cart_b';

async function makeProduct(
  overrides: Partial<{
    priceCents: number;
    stock: number;
    category: ProductCategory;
    status: 'draft' | 'published';
    deletedAt: Date | null;
  }> = {},
): Promise<string> {
  const [row] = await db
    .insert(products)
    .values({
      name: `Agente ${randomUUID().slice(0, 8)}`,
      description: 'Agente de prueba',
      priceCents: 150_000,
      stock: 5,
      category: 'picante',
      imageUrl: '/products/test.webp',
      status: 'published',
      ...overrides,
    })
    .returning({ id: products.id });
  return row.id;
}

async function rowsOf(userId: string) {
  return db
    .select({ productId: cartItems.productId, qty: cartItems.qty })
    .from(cartItems)
    .where(eq(cartItems.userId, userId));
}

function unwrap<T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T {
  if (!result.ok) throw new Error(`se esperaba ok y vino ${JSON.stringify(result.error)}`);
  return result.value;
}

function errorCode(result: { ok: true } | { ok: false; error: { code: string } }): string | null {
  return result.ok ? null : result.error.code;
}

beforeEach(async () => {
  await db.execute(
    sql`truncate table coupon_redemptions, order_items, orders, cart_coupons, cart_items, coupons, reviews, products cascade`,
  );
});

describe('schemas del carrito', () => {
  const productId = randomUUID();
  const schemas = { addCartItemSchema, setCartItemQtySchema };

  for (const [name, schema] of Object.entries(schemas)) {
    it.each([
      0,
      -5,
      1.5,
      99999999999,
      1e308,
      MAX_QTY_PER_LINE + 1,
      'abc',
      '5',
      true,
      null,
      undefined,
      [1, -5],
      {},
      Number.NaN,
      Number.POSITIVE_INFINITY,
      BigInt(2),
    ])(`${name} rechaza qty = %s`, (qty) => {
      expect(schema.safeParse({ productId, qty }).success).toBe(false);
    });

    it(`${name} acepta 1 y el máximo`, () => {
      expect(schema.safeParse({ productId, qty: 1 }).success).toBe(true);
      expect(schema.safeParse({ productId, qty: MAX_QTY_PER_LINE }).success).toBe(true);
    });

    it.each(['price', 'priceCents', 'total', 'discount', 'userId'])(`${name} rechaza la clave extra %s`, (key) => {
      expect(schema.safeParse({ productId, qty: 1, [key]: 1 }).success).toBe(false);
    });

    it.each(['abc', '-1', "1' OR 1=1", '', 42])(`${name} rechaza productId = %s`, (bad) => {
      expect(schema.safeParse({ productId: bad, qty: 1 }).success).toBe(false);
    });
  }

  it('removeCartItemSchema es estricto', () => {
    expect(removeCartItemSchema.safeParse({ productId }).success).toBe(true);
    expect(removeCartItemSchema.safeParse({ productId, userId: USER_B }).success).toBe(false);
    expect(removeCartItemSchema.safeParse({ productId: 'abc' }).success).toBe(false);
  });
});

describe('addItem', () => {
  it('crea la línea y suma sobre una existente', async () => {
    const productId = await makeProduct({ priceCents: 1999, stock: 5 });
    const first = unwrap(await addItem(USER_A, { productId, qty: 1 }));
    expect(first.lines).toHaveLength(1);
    expect(first.lines[0]).toMatchObject({ productId, qty: 1, unitPriceCents: 1999, lineTotalCents: 1999 });

    const second = unwrap(await addItem(USER_A, { productId, qty: 2 }));
    expect(second.lines[0]).toMatchObject({ qty: 3, lineTotalCents: 5997 });
    expect(second.subtotalCents).toBe(5997);
    expect(second.totalCents).toBe(5997);
    expect(await rowsOf(USER_A)).toEqual([{ productId, qty: 3 }]);
  });

  it('bloquea por encima del stock', async () => {
    const productId = await makeProduct({ stock: 3 });
    expect(errorCode(await addItem(USER_A, { productId, qty: 4 }))).toBe('OUT_OF_STOCK');
    expect(await rowsOf(USER_A)).toEqual([]);

    unwrap(await addItem(USER_A, { productId, qty: 2 }));
    expect(errorCode(await addItem(USER_A, { productId, qty: 2 }))).toBe('OUT_OF_STOCK');
    expect(await rowsOf(USER_A)).toEqual([{ productId, qty: 2 }]);
  });

  it('no deja superar el máximo por línea aunque haya stock', async () => {
    const productId = await makeProduct({ stock: 500 });
    unwrap(await addItem(USER_A, { productId, qty: MAX_QTY_PER_LINE }));
    expect(errorCode(await addItem(USER_A, { productId, qty: 1 }))).toBe('VALIDATION');
    expect(await rowsOf(USER_A)).toEqual([{ productId, qty: MAX_QTY_PER_LINE }]);
  });

  it('responde el mismo NOT_FOUND para borrador, borrado e inexistente', async () => {
    const draft = await makeProduct({ status: 'draft' });
    const deleted = await makeProduct({ deletedAt: new Date() });
    const results = await Promise.all([
      addItem(USER_A, { productId: draft, qty: 1 }),
      addItem(USER_A, { productId: deleted, qty: 1 }),
      addItem(USER_A, { productId: randomUUID(), qty: 1 }),
    ]);
    for (const result of results) {
      expect(result).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: expect.any(String) } });
    }
    expect(new Set(results.map((r) => JSON.stringify(r))).size).toBe(1);
    expect(await rowsOf(USER_A)).toEqual([]);
  });

  it('corta en el máximo de líneas', async () => {
    for (let i = 0; i < MAX_CART_LINES; i += 1) {
      unwrap(await addItem(USER_A, { productId: await makeProduct(), qty: 1 }));
    }
    const extra = await makeProduct();
    expect(errorCode(await addItem(USER_A, { productId: extra, qty: 1 }))).toBe('CONFLICT');
    expect(await rowsOf(USER_A)).toHaveLength(MAX_CART_LINES);
  });

  it('en paralelo nunca supera el stock ni el máximo por línea', async () => {
    const productId = await makeProduct({ stock: 7 });
    const results = await Promise.all(
      Array.from({ length: 10 }, () => addItem(USER_A, { productId, qty: 2 })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(await rowsOf(USER_A)).toEqual([{ productId, qty: 6 }]);
  });
});

describe('setItemQty y removeItem', () => {
  it('cambia la cantidad y recalcula', async () => {
    const productId = await makeProduct({ priceCents: 1999, stock: 5 });
    unwrap(await addItem(USER_A, { productId, qty: 1 }));
    const cart = unwrap(await setItemQty(USER_A, { productId, qty: 4 }));
    expect(cart.lines[0]).toMatchObject({ qty: 4, lineTotalCents: 7996 });
    expect(cart.totalCents).toBe(7996);
  });

  it('línea inexistente es NOT_FOUND y sobre stock es OUT_OF_STOCK', async () => {
    const productId = await makeProduct({ stock: 3 });
    expect(errorCode(await setItemQty(USER_A, { productId, qty: 1 }))).toBe('NOT_FOUND');
    unwrap(await addItem(USER_A, { productId, qty: 1 }));
    expect(errorCode(await setItemQty(USER_A, { productId, qty: 4 }))).toBe('OUT_OF_STOCK');
    expect(await rowsOf(USER_A)).toEqual([{ productId, qty: 1 }]);
  });

  it('quita la línea y es idempotente', async () => {
    const productId = await makeProduct();
    unwrap(await addItem(USER_A, { productId, qty: 2 }));
    expect(unwrap(await removeItem(USER_A, { productId })).lines).toEqual([]);
    expect(unwrap(await removeItem(USER_A, { productId })).lines).toEqual([]);
    expect(await rowsOf(USER_A)).toEqual([]);
  });
});

describe('aislamiento entre usuarios', () => {
  it('ninguna operación de B lee o modifica el carrito de A', async () => {
    const shared = await makeProduct({ stock: 9 });
    const onlyA = await makeProduct();
    unwrap(await addItem(USER_A, { productId: shared, qty: 3 }));
    unwrap(await addItem(USER_A, { productId: onlyA, qty: 1 }));

    expect((await computeCartTotals(USER_B)).lines).toEqual([]);

    unwrap(await addItem(USER_B, { productId: shared, qty: 1 }));
    expect(errorCode(await setItemQty(USER_B, { productId: onlyA, qty: 5 }))).toBe('NOT_FOUND');
    unwrap(await removeItem(USER_B, { productId: onlyA }));
    unwrap(await setItemQty(USER_B, { productId: shared, qty: 2 }));
    await db.transaction((tx) => clearCart(USER_B, tx));

    const cartA = await computeCartTotals(USER_A);
    expect(cartA.lines.map((l) => [l.productId, l.qty]).sort()).toEqual(
      [
        [shared, 3],
        [onlyA, 1],
      ].sort(),
    );
    expect(await rowsOf(USER_B)).toEqual([]);
  });
});

describe('lectura con datos vigentes', () => {
  it('saca del total el producto despublicado, borrado o sin stock y recorta al stock', async () => {
    const draft = await makeProduct({ priceCents: 1000 });
    const deleted = await makeProduct({ priceCents: 2000 });
    const soldOut = await makeProduct({ priceCents: 3000 });
    const shrunk = await makeProduct({ priceCents: 4000, stock: 5 });
    const fine = await makeProduct({ priceCents: 5000 });
    for (const productId of [draft, deleted, soldOut, fine]) {
      unwrap(await addItem(USER_A, { productId, qty: 1 }));
    }
    unwrap(await addItem(USER_A, { productId: shrunk, qty: 3 }));

    await db.update(products).set({ status: 'draft' }).where(eq(products.id, draft));
    await db.update(products).set({ deletedAt: new Date() }).where(eq(products.id, deleted));
    await db.update(products).set({ stock: 0 }).where(eq(products.id, soldOut));
    await db.update(products).set({ stock: 2 }).where(eq(products.id, shrunk));

    const totals = await computeCartTotals(USER_A);
    expect(totals.lines.map((l) => l.productId).sort()).toEqual([shrunk, fine].sort());
    expect(totals.subtotalCents).toBe(4000 * 2 + 5000);
    expect(totals.totalCents).toBe(13_000);
    expect(totals.notices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'removed', productId: draft, reason: 'unavailable' }),
        expect.objectContaining({ kind: 'removed', productId: deleted, reason: 'unavailable' }),
        expect.objectContaining({ kind: 'removed', productId: soldOut, reason: 'out_of_stock' }),
        expect.objectContaining({ kind: 'qty_adjusted', productId: shrunk, from: 3, to: 2 }),
      ]),
    );
    expect(totals.notices).toHaveLength(4);

    expect(await rowsOf(USER_A)).toHaveLength(5);

    const reconciled = await db.transaction((tx) => reconcileCart(USER_A, tx, { lockProducts: true }));
    expect(reconciled.subtotalCents).toBe(13_000);
    const persisted = await rowsOf(USER_A);
    expect(persisted.map((r) => [r.productId, r.qty]).sort()).toEqual(
      [
        [shrunk, 2],
        [fine, 1],
      ].sort(),
    );
    expect((await computeCartTotals(USER_A)).notices).toEqual([]);
  });

  it('una mutación limpia las líneas muertas y lo avisa', async () => {
    const gone = await makeProduct();
    const kept = await makeProduct();
    unwrap(await addItem(USER_A, { productId: gone, qty: 1 }));
    await db.update(products).set({ status: 'draft' }).where(eq(products.id, gone));

    const cart = unwrap(await addItem(USER_A, { productId: kept, qty: 1 }));
    expect(cart.lines.map((l) => l.productId)).toEqual([kept]);
    expect(cart.notices).toEqual([expect.objectContaining({ kind: 'removed', productId: gone })]);
    expect(await rowsOf(USER_A)).toEqual([{ productId: kept, qty: 1 }]);
  });

  it('usa el precio vigente y solo aritmética entera', async () => {
    const productId = await makeProduct({ priceCents: 1999, stock: 5 });
    unwrap(await addItem(USER_A, { productId, qty: 3 }));
    expect((await computeCartTotals(USER_A)).totalCents).toBe(5997);

    await db.update(products).set({ priceCents: 2501 }).where(eq(products.id, productId));
    const after = await computeCartTotals(USER_A);
    expect(after.lines[0].unitPriceCents).toBe(2501);
    expect(after.subtotalCents).toBe(7503);
    expect(after.totalCents).toBe(7503);
    for (const amount of [after.subtotalCents, after.discountCents, after.totalCents, after.lines[0].lineTotalCents]) {
      expect(Number.isSafeInteger(amount)).toBe(true);
    }
  });

  it('el DTO del cliente no expone categoría ni id de cupón', async () => {
    const productId = await makeProduct();
    unwrap(await addItem(USER_A, { productId, qty: 1 }));
    const dto = toCartDto(await computeCartTotals(USER_A));
    expect(Object.keys(dto).sort()).toEqual(
      ['couponCode', 'currency', 'discountCents', 'lines', 'notices', 'subtotalCents', 'totalCents'].sort(),
    );
    expect(Object.keys(dto.lines[0]).sort()).toEqual(
      ['imageUrl', 'lineTotalCents', 'maxQty', 'name', 'productId', 'qty', 'unitPriceCents'].sort(),
    );
  });
});

describe('barreras en la base', () => {
  it.each([0, -5, 11])('el CHECK rechaza qty = %s insertada directo', async (qty) => {
    const productId = await makeProduct();
    await expect(db.insert(cartItems).values({ userId: USER_A, productId, qty })).rejects.toThrow();
  });

  it('mutar el carrito no toca una orden pendiente', async () => {
    const productId = await makeProduct({ priceCents: 150_000 });
    const [order] = await db
      .insert(orders)
      .values({
        userId: USER_A,
        currency: 'ARS',
        subtotalCents: 150_000,
        totalCents: 150_000,
        shippingAddress: { fullName: 'A', street: 'Calle 1', city: 'CABA', province: 'CABA', postalCode: '1000' },
        provider: 'stripe',
        expiresAt: new Date(Date.now() + 60_000),
      })
      .returning({ id: orders.id });
    await db.insert(orderItems).values({
      orderId: order.id,
      productId,
      productName: 'Agente',
      unitPriceCents: 150_000,
      qty: 1,
      lineTotalCents: 150_000,
    });

    unwrap(await addItem(USER_A, { productId, qty: 3 }));
    unwrap(await setItemQty(USER_A, { productId, qty: 2 }));

    const [after] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(after).toMatchObject({ status: 'pending', subtotalCents: 150_000, totalCents: 150_000 });
    const items = await db
      .select({ qty: orderItems.qty })
      .from(orderItems)
      .where(and(eq(orderItems.orderId, order.id), eq(orderItems.productId, productId)));
    expect(items).toEqual([{ qty: 1 }]);
  });
});
