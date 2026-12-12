import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ORDER_STATUS_LABELS, ORDER_STATUS_TONES, formatDateTime } from '@/features/admin/format';
import { getOrderForAdmin } from '@/features/admin/orders-dal';
import { requireAdmin } from '@/lib/auth/session';
import { formatCents } from '@/lib/money';

export default async function AdminOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  const parsed = z.uuid().safeParse((await params).id);
  if (!parsed.success) notFound();
  const order = await getOrderForAdmin(admin, parsed.data);
  if (!order) notFound();
  const address = order.shippingAddress;

  return (
    <div className="page max-w-3xl">
      <Link href="/admin/pedidos" className="font-mono text-xs text-muted hover:text-paper">
        ← Pedidos
      </Link>
      <h1 className="page-title mt-3">Pedido {order.id.slice(0, 8)}</h1>
      <p className="mt-1 break-all font-mono text-xs text-muted">{order.id}</p>

      <dl className="card mt-8 grid gap-4 p-5 text-sm sm:grid-cols-2">
        <div>
          <dt className="label">Estado</dt>
          <dd className={ORDER_STATUS_TONES[order.status]}>{ORDER_STATUS_LABELS[order.status]}</dd>
        </div>
        <div>
          <dt className="label">Cliente</dt>
          <dd className="break-all font-mono text-xs">{order.userId}</dd>
        </div>
        <div>
          <dt className="label">Creado</dt>
          <dd>{formatDateTime(order.createdAt)}</dd>
        </div>
        <div>
          <dt className="label">Pagado</dt>
          <dd>{order.paidAt ? formatDateTime(order.paidAt) : 'No'}</dd>
        </div>
        <div>
          <dt className="label">Pasarela</dt>
          <dd>{order.provider}</dd>
        </div>
        <div>
          <dt className="label">Envío</dt>
          <dd className="break-words">
            {address.fullName}
            <br />
            {address.street}
            <br />
            {address.city}, {address.province} ({address.postalCode})
          </dd>
        </div>
      </dl>

      <div className="card mt-6 overflow-x-auto">
        <table className="w-full min-w-[480px] text-left text-sm">
          <thead className="border-b border-line font-mono text-xs uppercase tracking-wider text-muted">
            <tr>
              <th scope="col" className="px-4 py-3 font-normal">Agente</th>
              <th scope="col" className="px-4 py-3 text-right font-normal">Precio</th>
              <th scope="col" className="px-4 py-3 text-right font-normal">Cant.</th>
              <th scope="col" className="px-4 py-3 text-right font-normal">Subtotal</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {order.items.map((item, index) => (
              <tr key={`${index}-${item.productName}`}>
                <td className="px-4 py-3">{item.productName}</td>
                <td className="px-4 py-3 text-right font-mono">{formatCents(item.unitPriceCents)}</td>
                <td className="px-4 py-3 text-right font-mono">{item.qty}</td>
                <td className="px-4 py-3 text-right font-mono">{formatCents(item.lineTotalCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="mt-6 ml-auto flex max-w-xs flex-col gap-2 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted">Subtotal</dt>
          <dd className="font-mono">{formatCents(order.subtotalCents)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">Descuento</dt>
          <dd className="font-mono">−{formatCents(order.discountCents)}</dd>
        </div>
        <div className="flex justify-between border-t border-line pt-2 font-semibold">
          <dt>Total ({order.currency})</dt>
          <dd className="font-mono">{formatCents(order.totalCents)}</dd>
        </div>
      </dl>
    </div>
  );
}
