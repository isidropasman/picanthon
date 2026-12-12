import Link from 'next/link';
import { ORDER_STATUS_LABELS, ORDER_STATUS_TONES, formatDateTime } from '@/features/admin/format';
import { listAllOrders } from '@/features/admin/orders-dal';
import { ORDER_STATUSES, parseAdminListQuery, type OrderStatus } from '@/features/admin/schemas';
import { Pagination } from '@/features/catalog/components/pagination';
import { requireAdmin } from '@/lib/auth/session';
import { formatCents } from '@/lib/money';

function ordersHref(status: OrderStatus | undefined, page: number): string {
  const params = new URLSearchParams();
  if (status) params.set('estado', status);
  if (page > 1) params.set('pagina', String(page));
  const search = params.toString();
  return search ? `/admin/pedidos?${search}` : '/admin/pedidos';
}

const chip = (active: boolean) =>
  `rounded-full border px-3 py-1.5 text-sm transition ${
    active ? 'border-chili bg-chili/10 text-paper' : 'border-line text-muted hover:border-muted hover:text-paper'
  }`;

export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requireAdmin();
  const query = parseAdminListQuery(await searchParams);
  const list = await listAllOrders(admin, query);

  return (
    <div className="page">
      <h1 className="page-title">Pedidos</h1>
      <p className="mt-1 text-sm text-muted">{list.total} en total.</p>

      <nav aria-label="Filtrar por estado" className="mt-6 flex flex-wrap gap-2">
        <Link href={ordersHref(undefined, 1)} prefetch={false} className={chip(!query.status)}>
          Todos
        </Link>
        {ORDER_STATUSES.map((status) => (
          <Link
            key={status}
            href={ordersHref(status, 1)}
            prefetch={false}
            className={chip(query.status === status)}
          >
            {ORDER_STATUS_LABELS[status]}
          </Link>
        ))}
      </nav>

      <div className="card mt-6 overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="border-b border-line font-mono text-xs uppercase tracking-wider text-muted">
            <tr>
              <th scope="col" className="px-4 py-3 font-normal">Pedido</th>
              <th scope="col" className="px-4 py-3 font-normal">Cliente</th>
              <th scope="col" className="px-4 py-3 font-normal">Estado</th>
              <th scope="col" className="px-4 py-3 text-right font-normal">Total</th>
              <th scope="col" className="px-4 py-3 font-normal">Creado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {list.items.map((order) => (
              <tr key={order.id}>
                <td className="px-4 py-3 font-mono text-xs">
                  <Link href={`/admin/pedidos/${order.id}`} prefetch={false} className="hover:text-chili">
                    {order.id.slice(0, 8)}
                  </Link>
                </td>
                <td className="px-4 py-3 font-mono text-xs text-muted">{order.userId}</td>
                <td className={`px-4 py-3 ${ORDER_STATUS_TONES[order.status]}`}>
                  {ORDER_STATUS_LABELS[order.status]}
                </td>
                <td className="px-4 py-3 text-right font-mono">{formatCents(order.totalCents)}</td>
                <td className="px-4 py-3 text-muted">{formatDateTime(order.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.items.length === 0 ? <p className="p-8 text-center text-muted">No hay pedidos para mostrar.</p> : null}
      </div>

      <Pagination
        page={list.page}
        totalPages={list.totalPages}
        hrefFor={(target) => ordersHref(query.status, target)}
      />
    </div>
  );
}
