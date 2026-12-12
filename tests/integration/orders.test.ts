import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/client';
import { orders, products } from '@/db/schema';
import { createOrder } from '@/features/checkout/create-order';
import { getOpenOrderForUser, getOrderForUser, listOrdersForUser, ORDERS_PAGE_SIZE } from '@/features/orders/dal';
import {
  ADDRESS,
  backdateOrder,
  makeProduct,
  makeProfile,
  ordersOf,
  putInCart,
  resetDb,
} from './checkout-fixtures';

const USER_A = 'user_orders_a';
const USER_B = 'user_orders_b';

async function orderFor(userId: string, qty = 1): Promise<{ orderId: string; productId: string }> {
  const productId = await makeProduct({ name: 'Agente Fotografiado', stock: 10, priceCents: 180_000 });
  await makeProfile(userId);
  await putInCart(userId, productId, qty);
  const created = await createOrder(userId);
  if (!created.ok || created.value.kind !== 'ready') throw new Error('no se pudo crear la orden');
  return { orderId: created.value.orderId, productId };
}

async function insertClosedOrders(userId: string, n: number): Promise<void> {
  const base = Date.now() - 86_400_000;
  await db.insert(orders).values(
    Array.from({ length: n }, (_, i) => ({
      userId,
      status: 'cancelled' as const,
      currency: 'ARS',
      subtotalCents: 100_000 + i,
      totalCents: 100_000 + i,
      shippingAddress: ADDRESS,
      provider: 'stripe' as const,
      createdAt: new Date(base + i * 1000),
      expiresAt: new Date(base),
      closedAt: new Date(base),
    })),
  );
}

beforeEach(resetDb);

describe('mis pedidos: aislamiento por usuario', () => {
  it('A no puede leer el pedido de B: misma respuesta que un id inexistente', async () => {
    const a = await orderFor(USER_A);
    const b = await orderFor(USER_B);

    expect(await getOrderForUser(USER_A, b.orderId)).toBeNull();
    expect(await getOrderForUser(USER_B, a.orderId)).toBeNull();
    expect(await getOrderForUser(USER_A, randomUUID())).toBeNull();
    expect((await getOrderForUser(USER_A, a.orderId))?.id).toBe(a.orderId);
    expect((await getOrderForUser(USER_B, b.orderId))?.id).toBe(b.orderId);
  });

  it('la lista trae solo los pedidos propios', async () => {
    const a = await orderFor(USER_A);
    const b = await orderFor(USER_B);
    await insertClosedOrders(USER_B, 3);

    const listA = await listOrdersForUser(USER_A, 1);
    const listB = await listOrdersForUser(USER_B, 1);

    expect(listA.orders.map((o) => o.id)).toEqual([a.orderId]);
    expect(listB.orders).toHaveLength(4);
    expect(listB.orders.map((o) => o.id)).toContain(b.orderId);
    expect(listB.orders.map((o) => o.id)).not.toContain(a.orderId);
    expect(await listOrdersForUser('user_sin_pedidos', 1)).toEqual({ orders: [], hasNext: false });
  });

  it('la orden pendiente abierta también se busca por usuario', async () => {
    const a = await orderFor(USER_A);
    expect(await getOpenOrderForUser(USER_A)).toMatchObject({ id: a.orderId });
    expect(await getOpenOrderForUser(USER_B)).toBeNull();
  });
});

describe('mis pedidos: forma de los datos', () => {
  it('los DTO no exponen campos internos', async () => {
    const a = await orderFor(USER_A, 2);
    await db.update(orders).set({ providerSessionId: 'cs_test_interno' }).where(eq(orders.id, a.orderId));

    const detail = await getOrderForUser(USER_A, a.orderId);
    const [summary] = (await listOrdersForUser(USER_A, 1)).orders;

    expect(Object.keys(detail ?? {}).sort()).toEqual(
      [
        'createdAt',
        'currency',
        'discountCents',
        'id',
        'itemCount',
        'items',
        'paidAt',
        'shippingAddress',
        'status',
        'subtotalCents',
        'totalCents',
      ].sort(),
    );
    expect(Object.keys(summary ?? {}).sort()).toEqual(
      ['createdAt', 'currency', 'id', 'itemCount', 'status', 'totalCents'].sort(),
    );
    expect(Object.keys(detail?.items[0] ?? {}).sort()).toEqual(
      ['lineTotalCents', 'productName', 'qty', 'unitPriceCents'].sort(),
    );
    const serialized = JSON.stringify({ detail, summary });
    for (const leak of [USER_A, 'cs_test_interno', a.productId, 'stripe']) expect(serialized).not.toContain(leak);
    expect(detail).toMatchObject({
      status: 'pending',
      itemCount: 2,
      subtotalCents: 360_000,
      totalCents: 360_000,
      shippingAddress: ADDRESS,
      paidAt: null,
    });
    expect(summary).toMatchObject({ itemCount: 2, totalCents: 360_000 });
  });

  it('el detalle sale de la foto: sobrevive a que el producto cambie de nombre, precio o se dé de baja', async () => {
    const a = await orderFor(USER_A);
    await db
      .update(products)
      .set({ name: 'Otro nombre', priceCents: 999_999, deletedAt: new Date(), status: 'draft' })
      .where(eq(products.id, a.productId));

    const detail = await getOrderForUser(USER_A, a.orderId);

    expect(detail?.items).toEqual([
      { productName: 'Agente Fotografiado', unitPriceCents: 180_000, qty: 1, lineTotalCents: 180_000 },
    ]);
    expect(detail?.totalCents).toBe(180_000);
  });

  it('una pendiente con el plazo vencido se muestra como vencida sin escribir nada', async () => {
    const a = await orderFor(USER_A);
    await backdateOrder(a.orderId, 1);

    expect((await getOrderForUser(USER_A, a.orderId))?.status).toBe('expired');
    expect((await listOrdersForUser(USER_A, 1)).orders[0]?.status).toBe('expired');
    expect(await getOpenOrderForUser(USER_A)).toBeNull();
    expect((await ordersOf(USER_A))[0]?.status).toBe('pending');
  });

  it('pagina de a 20, de la más nueva a la más vieja', async () => {
    await insertClosedOrders(USER_A, ORDERS_PAGE_SIZE + 5);
    await insertClosedOrders(USER_B, 2);

    const first = await listOrdersForUser(USER_A, 1);
    const second = await listOrdersForUser(USER_A, 2);
    const third = await listOrdersForUser(USER_A, 3);

    expect(first.orders).toHaveLength(ORDERS_PAGE_SIZE);
    expect(first.hasNext).toBe(true);
    expect(second.orders).toHaveLength(5);
    expect(second.hasNext).toBe(false);
    expect(third).toEqual({ orders: [], hasNext: false });
    const totals = [...first.orders, ...second.orders].map((o) => o.totalCents);
    expect(totals).toEqual([...totals].sort((x, y) => y - x));
    expect(new Set([...first.orders, ...second.orders].map((o) => o.id)).size).toBe(ORDERS_PAGE_SIZE + 5);
  });
});
