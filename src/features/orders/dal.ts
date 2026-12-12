import 'server-only';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { orderItems, orders } from '@/db/schema';
import type { OrderDetailDto, OrderStatusView, OrderSummaryDto } from '@/features/orders/dto';

export const ORDERS_PAGE_SIZE = 20;

type StoredStatus = (typeof orders.status.enumValues)[number];

// Solo presentación: una pendiente con el plazo vencido ya no se puede pagar aunque el barrido
// todavía no la haya cerrado. La lectura no escribe.
function statusView(status: StoredStatus, expiresAt: Date, now: Date): OrderStatusView {
  return status === 'pending' && expiresAt.getTime() <= now.getTime() ? 'expired' : status;
}

const summaryColumns = {
  id: orders.id,
  createdAt: orders.createdAt,
  status: orders.status,
  expiresAt: orders.expiresAt,
  totalCents: orders.totalCents,
  currency: orders.currency,
};

// Toda lectura lleva user_id de la sesión en el WHERE. Este archivo no tiene ninguna función sin userId.
export async function listOrdersForUser(
  userId: string,
  page: number,
): Promise<{ orders: OrderSummaryDto[]; hasNext: boolean }> {
  const rows = await db
    .select(summaryColumns)
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.createdAt), desc(orders.id))
    .limit(ORDERS_PAGE_SIZE + 1)
    .offset((page - 1) * ORDERS_PAGE_SIZE);
  const visible = rows.slice(0, ORDERS_PAGE_SIZE);

  const counts =
    visible.length === 0
      ? []
      : await db
          .select({ orderId: orderItems.orderId, itemCount: sql<number>`sum(${orderItems.qty})::int` })
          .from(orderItems)
          .where(
            inArray(
              orderItems.orderId,
              visible.map((row) => row.id),
            ),
          )
          .groupBy(orderItems.orderId);
  const itemCount = new Map(counts.map((row) => [row.orderId, row.itemCount]));

  const now = new Date();
  return {
    orders: visible.map((row) => ({
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      status: statusView(row.status, row.expiresAt, now),
      totalCents: row.totalCents,
      currency: row.currency,
      itemCount: itemCount.get(row.id) ?? 0,
    })),
    hasNext: rows.length > ORDERS_PAGE_SIZE,
  };
}

// Pedido ajeno y pedido inexistente devuelven lo mismo: null, que la página convierte en 404.
export async function getOrderForUser(userId: string, orderId: string): Promise<OrderDetailDto | null> {
  const [order] = await db
    .select({
      ...summaryColumns,
      paidAt: orders.paidAt,
      subtotalCents: orders.subtotalCents,
      discountCents: orders.discountCents,
      shippingAddress: orders.shippingAddress,
    })
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
    .limit(1);
  if (!order) return null;

  // Solo la foto de la orden: sin join a products, un producto dado de baja no rompe el detalle.
  const items = await db
    .select({
      productName: orderItems.productName,
      unitPriceCents: orderItems.unitPriceCents,
      qty: orderItems.qty,
      lineTotalCents: orderItems.lineTotalCents,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id))
    .orderBy(asc(orderItems.productName), asc(orderItems.productId));

  return {
    id: order.id,
    createdAt: order.createdAt.toISOString(),
    status: statusView(order.status, order.expiresAt, new Date()),
    totalCents: order.totalCents,
    currency: order.currency,
    itemCount: items.reduce((sum, item) => sum + item.qty, 0),
    paidAt: order.paidAt?.toISOString() ?? null,
    subtotalCents: order.subtotalCents,
    discountCents: order.discountCents,
    shippingAddress: {
      fullName: order.shippingAddress.fullName,
      street: order.shippingAddress.street,
      city: order.shippingAddress.city,
      province: order.shippingAddress.province,
      postalCode: order.shippingAddress.postalCode,
    },
    items,
  };
}

export async function getOpenOrderForUser(userId: string): Promise<{ id: string; totalCents: number } | null> {
  const [order] = await db
    .select({ id: orders.id, totalCents: orders.totalCents })
    .from(orders)
    .where(and(eq(orders.userId, userId), eq(orders.status, 'pending'), sql`${orders.expiresAt} > now()`))
    .limit(1);
  return order ?? null;
}
