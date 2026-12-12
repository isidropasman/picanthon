import 'server-only';
import { asc, count, desc, eq } from 'drizzle-orm';
import { db } from '@/db/client';
import { orderItems, orders } from '@/db/schema';
import type { AdminOrderDto, AdminOrderPageDto } from '@/features/admin/dto';
import type { OrderStatus } from '@/features/admin/schemas';
import type { AdminUser } from '@/lib/auth/session';

export const ADMIN_ORDERS_PAGE_SIZE = 20;

const rowColumns = {
  id: orders.id,
  userId: orders.userId,
  status: orders.status,
  totalCents: orders.totalCents,
  currency: orders.currency,
  createdAt: orders.createdAt,
  paidAt: orders.paidAt,
};

export async function listAllOrders(
  _actor: AdminUser,
  query: { page: number; status?: OrderStatus },
): Promise<AdminOrderPageDto> {
  const where = query.status ? eq(orders.status, query.status) : undefined;
  const [items, totals] = await Promise.all([
    db
      .select(rowColumns)
      .from(orders)
      .where(where)
      .orderBy(desc(orders.createdAt), desc(orders.id))
      .limit(ADMIN_ORDERS_PAGE_SIZE)
      .offset((query.page - 1) * ADMIN_ORDERS_PAGE_SIZE),
    db.select({ total: count() }).from(orders).where(where),
  ]);
  const total = totals[0]?.total ?? 0;
  return {
    items,
    page: query.page,
    totalPages: Math.max(1, Math.ceil(total / ADMIN_ORDERS_PAGE_SIZE)),
    total,
  };
}

export async function getOrderForAdmin(_actor: AdminUser, id: string): Promise<AdminOrderDto | null> {
  const [order] = await db
    .select({
      ...rowColumns,
      subtotalCents: orders.subtotalCents,
      discountCents: orders.discountCents,
      shippingAddress: orders.shippingAddress,
      provider: orders.provider,
    })
    .from(orders)
    .where(eq(orders.id, id))
    .limit(1);
  if (!order) return null;

  // Sin join a products: nombre y precio son la copia del pedido, así un producto borrado no rompe la vista.
  const items = await db
    .select({
      productName: orderItems.productName,
      unitPriceCents: orderItems.unitPriceCents,
      qty: orderItems.qty,
      lineTotalCents: orderItems.lineTotalCents,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, id))
    .orderBy(asc(orderItems.productName));

  return { ...order, items };
}
