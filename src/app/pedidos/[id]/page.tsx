import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { OrderStatusBadge } from '@/features/orders/components/order-status-badge';
import { getOrderForUser } from '@/features/orders/dal';
import { formatOrderDate, shortOrderId } from '@/features/orders/format';
import { AddressBlock } from '@/features/profile/components/address-block';
import { requireUser } from '@/lib/auth/session';
import { formatCents } from '@/lib/money';

export const metadata: Metadata = { title: 'Pedido' };

const orderIdSchema = z.uuid();

// Id mal formado, pedido inexistente y pedido ajeno terminan en el mismo notFound().
export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const parsed = orderIdSchema.safeParse((await params).id);
  if (!parsed.success) notFound();
  const order = await getOrderForUser(user.userId, parsed.data);
  if (!order) notFound();

  return (
    <div className="page max-w-3xl space-y-8">
      <header className="space-y-2">
        <p className="eyebrow">Pedido</p>
        <h1 className="page-title font-mono">#{shortOrderId(order.id)}</h1>
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
          <OrderStatusBadge status={order.status} />
          <span>Creado el {formatOrderDate(order.createdAt)}</span>
          {order.paidAt && <span>Pagado el {formatOrderDate(order.paidAt)}</span>}
        </div>
      </header>

      <section className="card divide-y divide-line">
        <ul className="divide-y divide-line">
          {order.items.map((item, index) => (
            <li key={index} className="flex items-start justify-between gap-4 p-4 text-sm">
              <div className="[overflow-wrap:anywhere]">
                <p className="font-medium">{item.productName}</p>
                <p className="text-muted">
                  {item.qty} × {formatCents(item.unitPriceCents)}
                </p>
              </div>
              <p className="shrink-0 font-mono">{formatCents(item.lineTotalCents)}</p>
            </li>
          ))}
        </ul>
        <dl className="space-y-2 p-4 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted">Subtotal</dt>
            <dd className="font-mono">{formatCents(order.subtotalCents)}</dd>
          </div>
          {order.discountCents > 0 && (
            <div className="flex justify-between">
              <dt className="text-muted">Descuento</dt>
              <dd className="font-mono text-ok">− {formatCents(order.discountCents)}</dd>
            </div>
          )}
          <div className="flex justify-between text-base font-semibold">
            <dt>Total</dt>
            <dd className="font-mono">{formatCents(order.totalCents)}</dd>
          </div>
        </dl>
      </section>

      <section className="card space-y-3 p-4">
        <h2 className="label">Dirección de envío</h2>
        <AddressBlock address={order.shippingAddress} />
      </section>

      <div className="flex flex-wrap gap-3">
        <Link href="/pedidos" className="btn-ghost">
          Volver a mis pedidos
        </Link>
        {order.status === 'pending' && (
          <Link href="/checkout" className="btn">
            Continuar con el pago
          </Link>
        )}
      </div>
    </div>
  );
}
