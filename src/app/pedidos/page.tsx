import type { Metadata } from 'next';
import Link from 'next/link';
import { after } from 'next/server';
import { z } from 'zod';
import { sweepExpiredOrdersThrottled } from '@/features/checkout/create-order';
import { OrderStatusBadge } from '@/features/orders/components/order-status-badge';
import { listOrdersForUser } from '@/features/orders/dal';
import { formatOrderDate, shortOrderId } from '@/features/orders/format';
import { requireUser } from '@/lib/auth/session';
import { formatCents } from '@/lib/money';

export const metadata: Metadata = { title: 'Mis pedidos' };

const pageSchema = z.coerce.number().int().min(1).max(500).catch(1);

// El único parámetro que se lee es `pagina`. De quién son los pedidos lo decide la sesión.
export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  after(() => sweepExpiredOrdersThrottled());
  const page = pageSchema.parse((await searchParams).pagina);
  const { orders, hasNext } = await listOrdersForUser(user.userId, page);

  return (
    <div className="page max-w-3xl space-y-8">
      <header className="space-y-2">
        <p className="eyebrow">Tu cuenta</p>
        <h1 className="page-title">Mis pedidos</h1>
      </header>

      {orders.length === 0 ? (
        <section className="card space-y-4 p-6">
          <p className="text-sm text-muted">
            {page === 1 ? 'Todavía no hiciste ningún pedido.' : 'No hay más pedidos.'}
          </p>
          <Link href={page === 1 ? '/' : '/pedidos'} className="btn-ghost">
            {page === 1 ? 'Ver agentes' : 'Volver al inicio de la lista'}
          </Link>
        </section>
      ) : (
        <ul className="card divide-y divide-line">
          {orders.map((order) => (
            <li key={order.id}>
              <Link
                href={`/pedidos/${order.id}`}
                className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm transition hover:bg-raised"
              >
                <div className="space-y-1">
                  <p className="font-mono font-medium">#{shortOrderId(order.id)}</p>
                  <p className="text-muted">
                    {formatOrderDate(order.createdAt)} · {order.itemCount}{' '}
                    {order.itemCount === 1 ? 'agente' : 'agentes'}
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <OrderStatusBadge status={order.status} />
                  <p className="font-mono">{formatCents(order.totalCents)}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {(page > 1 || hasNext) && (
        <nav className="flex justify-between" aria-label="Paginación">
          {page > 1 ? (
            <Link href={`/pedidos?pagina=${page - 1}`} className="btn-ghost">
              Anteriores
            </Link>
          ) : (
            <span />
          )}
          {hasNext && (
            <Link href={`/pedidos?pagina=${page + 1}`} className="btn-ghost">
              Siguientes
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
