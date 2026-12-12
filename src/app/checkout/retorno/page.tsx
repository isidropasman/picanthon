import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { after } from 'next/server';
import { z } from 'zod';
import { RefreshPending } from '@/app/checkout/retorno/_components/refresh-pending';
import { sweepExpiredOrdersThrottled } from '@/features/checkout/create-order';
import { OrderStatusBadge } from '@/features/orders/components/order-status-badge';
import { getOrderForUser } from '@/features/orders/dal';
import { shortOrderId } from '@/features/orders/format';
import { requireUser } from '@/lib/auth/session';
import { formatCents } from '@/lib/money';

export const metadata: Metadata = { title: 'Estado del pago' };

const orderIdSchema = z.uuid();

// Solo lectura: muestra el estado guardado en la base. Ningún parámetro de la URL (ni los que agrega
// la pasarela) cambia una orden; a "pagado" solo se llega por el webhook firmado.
export default async function CheckoutReturnPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const parsed = orderIdSchema.safeParse((await searchParams).pedido);
  if (!parsed.success) notFound();
  const order = await getOrderForUser(user.userId, parsed.data);
  if (!order) notFound();
  after(() => sweepExpiredOrdersThrottled());

  return (
    <div className="page max-w-2xl space-y-6">
      <header className="space-y-2">
        <p className="eyebrow">Pedido {shortOrderId(order.id)}</p>
        <h1 className="page-title">
          {order.status === 'paid' && '¡Pago confirmado!'}
          {order.status === 'pending' && 'Estamos confirmando tu pago'}
          {(order.status === 'cancelled' || order.status === 'expired') && 'El pago no se completó'}
        </h1>
        <OrderStatusBadge status={order.status} />
      </header>

      <div className="card space-y-3 p-4 text-sm">
        <p>
          Total: <span className="font-mono">{formatCents(order.totalCents)}</span>
        </p>
        {order.status === 'paid' && <p className="text-muted">Ya registramos tu pago. Gracias por tu compra.</p>}
        {order.status === 'pending' && (
          <>
            <p className="text-muted">
              Todavía no recibimos la confirmación de la pasarela. Si ya pagaste, suele tardar unos segundos.
            </p>
            <RefreshPending />
          </>
        )}
        {(order.status === 'cancelled' || order.status === 'expired') && (
          <p className="text-muted">No se te cobró nada por este pedido. Podés volver a intentarlo desde el carrito.</p>
        )}
      </div>

      <div className="flex flex-wrap gap-3">
        <Link href={`/pedidos/${order.id}`} className="btn">
          Ver el pedido
        </Link>
        {order.status !== 'paid' && (
          <Link href="/checkout" className="btn-ghost">
            Volver al checkout
          </Link>
        )}
      </div>
    </div>
  );
}
