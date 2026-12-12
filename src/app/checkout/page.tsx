import type { Metadata } from 'next';
import Link from 'next/link';
import { after } from 'next/server';
import { PayButton } from '@/app/checkout/_components/pay-button';
import { computeCartTotals } from '@/features/cart/dal';
import { sweepExpiredOrdersThrottled } from '@/features/checkout/create-order';
import { getOpenOrderForUser } from '@/features/orders/dal';
import { shortOrderId } from '@/features/orders/format';
import { AddressBlock } from '@/features/profile/components/address-block';
import { getProfile } from '@/features/profile/dal';
import { requireUser } from '@/lib/auth/session';
import { formatCents } from '@/lib/money';

export const metadata: Metadata = { title: 'Checkout' };

export default async function CheckoutPage() {
  const user = await requireUser();
  after(() => sweepExpiredOrdersThrottled());

  const [profile, cart, openOrder] = await Promise.all([
    getProfile(user.userId),
    computeCartTotals(user.userId),
    getOpenOrderForUser(user.userId),
  ]);
  const hasLines = cart.lines.length > 0;

  return (
    <div className="page max-w-3xl space-y-8">
      <header className="space-y-2">
        <p className="eyebrow">Checkout</p>
        <h1 className="page-title">Revisá tu pedido</h1>
        <p className="text-sm text-muted">
          El total se calcula en el servidor con los precios vigentes al momento de pagar.
        </p>
      </header>

      {openOrder && (
        <p className="notice-ok">
          Ya tenés un pago iniciado (pedido {shortOrderId(openOrder.id)}, {formatCents(openOrder.totalCents)}).
          Si no cambiaste el carrito, vas a continuar ese mismo pago.
        </p>
      )}

      {hasLines ? (
        <section className="card divide-y divide-line">
          <ul className="divide-y divide-line">
            {cart.lines.map((line) => (
              <li key={line.productId} className="flex items-start justify-between gap-4 p-4 text-sm">
                <div className="[overflow-wrap:anywhere]">
                  <p className="font-medium">{line.name}</p>
                  <p className="text-muted">
                    {line.qty} × {formatCents(line.unitPriceCents)}
                  </p>
                </div>
                <p className="shrink-0 font-mono">{formatCents(line.lineTotalCents)}</p>
              </li>
            ))}
          </ul>
          <dl className="space-y-2 p-4 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted">Subtotal</dt>
              <dd className="font-mono">{formatCents(cart.subtotalCents)}</dd>
            </div>
            {cart.coupon && (
              <div className="flex justify-between">
                <dt className="text-muted">Cupón {cart.coupon.code}</dt>
                <dd className="font-mono text-ok">− {formatCents(cart.discountCents)}</dd>
              </div>
            )}
            <div className="flex justify-between text-base font-semibold">
              <dt>Total</dt>
              <dd className="font-mono">{formatCents(cart.totalCents)}</dd>
            </div>
          </dl>
        </section>
      ) : (
        !openOrder && (
          <section className="card space-y-4 p-6">
            <p className="text-sm text-muted">Tu carrito está vacío.</p>
            <Link href="/" className="btn-ghost">
              Ver agentes
            </Link>
          </section>
        )
      )}

      <section className="card space-y-3 p-4">
        <h2 className="label">Dirección de envío</h2>
        {profile ? (
          <>
            <AddressBlock address={profile} />
            <Link href="/perfil?desde=checkout" className="text-sm underline">
              Cambiar dirección
            </Link>
          </>
        ) : (
          <>
            <p className="text-sm text-muted">Necesitamos una dirección de envío antes de que puedas pagar.</p>
            <Link href="/perfil?desde=checkout" className="btn-ghost">
              Completar perfil
            </Link>
          </>
        )}
      </section>

      {profile && (hasLines || openOrder) && (
        <PayButton label={hasLines ? `Pagar ${formatCents(cart.totalCents)}` : 'Continuar con el pago'} />
      )}

      <Link href="/carrito" className="btn-ghost">
        Volver al carrito
      </Link>
    </div>
  );
}
