'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useAction } from 'next-safe-action/hooks';
import { removeCartItem, setCartItemQty } from '@/features/cart/actions';
import type { CartDto, CartLineDto, CartNotice } from '@/features/cart/dto';
import { applyCoupon, removeCoupon } from '@/features/coupons/actions';
import { COUPON_CODE_RAW_MAX } from '@/features/coupons/schemas';
import { unwrapAction } from '@/lib/action-result';
import type { AppError } from '@/lib/errors';
import { formatCents } from '@/lib/money';
import type { Result } from '@/lib/result';

type Settle = (result: Result<CartDto, AppError>) => void;

function noticeText(notice: CartNotice): string {
  if (notice.kind === 'coupon_removed') {
    return 'El cupón dejó de aplicar a tu carrito y lo quitamos.';
  }
  if (notice.kind === 'qty_adjusted') {
    return `Ajustamos ${notice.name} de ${notice.from} a ${notice.to} por el stock disponible.`;
  }
  return notice.reason === 'out_of_stock'
    ? `${notice.name} se quedó sin stock y salió de tu carrito.`
    : `${notice.name} ya no está disponible y salió de tu carrito.`;
}

function CartLineRow({ line, onSettled }: { line: CartLineDto; onSettled: Settle }) {
  const setQty = useAction(setCartItemQty);
  const remove = useAction(removeCartItem);
  const busy = setQty.isPending || remove.isPending;

  return (
    <li className="flex flex-wrap items-center gap-4 p-4">
      <Image
        src={line.imageUrl}
        alt=""
        width={72}
        height={72}
        className="h-18 w-18 rounded-md border border-line object-cover"
      />
      <div className="min-w-40 flex-1">
        <Link href={`/productos/${line.productId}`} className="font-medium hover:text-chili">
          {line.name}
        </Link>
        <p className="mt-1 font-mono text-xs text-muted">{formatCents(line.unitPriceCents)} c/u</p>
      </div>
      <div>
        <label htmlFor={`qty-${line.productId}`} className="sr-only">
          Cantidad de {line.name}
        </label>
        <select
          id={`qty-${line.productId}`}
          className="field w-20"
          value={line.qty}
          disabled={busy}
          onChange={async (event) => {
            const qty = Number.parseInt(event.target.value, 10);
            onSettled(unwrapAction(await setQty.executeAsync({ productId: line.productId, qty })));
          }}
        >
          {Array.from({ length: line.maxQty }, (_, index) => index + 1).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
      <p className="w-32 text-right font-mono text-sm">{formatCents(line.lineTotalCents)}</p>
      <button
        type="button"
        className="btn-danger"
        disabled={busy}
        onClick={async () => {
          onSettled(unwrapAction(await remove.executeAsync({ productId: line.productId })));
        }}
      >
        Quitar
      </button>
    </li>
  );
}

function CouponBox({ couponCode, onSettled }: { couponCode: string | null; onSettled: Settle }) {
  const apply = useAction(applyCoupon);
  const remove = useAction(removeCoupon);
  const [code, setCode] = useState('');

  if (couponCode !== null) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          Cupón aplicado: <span className="font-mono font-semibold text-ok">{couponCode}</span>
        </p>
        <button
          type="button"
          className="btn-ghost"
          disabled={remove.isPending}
          onClick={async () => {
            onSettled(unwrapAction(await remove.executeAsync({})));
          }}
        >
          Quitar cupón
        </button>
      </div>
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = unwrapAction(await apply.executeAsync({ code }));
    if (result.ok) setCode('');
    onSettled(result);
  }

  return (
    <form onSubmit={handleSubmit}>
      <label htmlFor="coupon-code" className="label">
        Cupón de descuento
      </label>
      <div className="flex gap-2">
        <input
          id="coupon-code"
          name="code"
          className="field font-mono uppercase"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          maxLength={COUPON_CODE_RAW_MAX}
          autoComplete="off"
          spellCheck={false}
          required
        />
        <button type="submit" className="btn-ghost" disabled={apply.isPending || code.length === 0}>
          {apply.isPending ? 'Aplicando…' : 'Aplicar'}
        </button>
      </div>
    </form>
  );
}

export function CartView({ initial }: { initial: CartDto }) {
  // La respuesta de la última mutación trae los avisos que el render del servidor ya no ve
  // (la reconciliación los consumió); ante un error se vuelve a lo que mande el servidor.
  const [latest, setLatest] = useState<CartDto | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const cart = latest ?? initial;

  const settle: Settle = (result) => {
    if (result.ok) {
      setLatest(result.value);
      setError(null);
      return;
    }
    setLatest(null);
    setError(result.error);
  };

  return (
    <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_22rem]">
      <section aria-label="Productos en el carrito" className="space-y-4">
        <div aria-live="polite" className="space-y-2">
          {error ? <p className="notice-error">{error.message}</p> : null}
          {cart.notices.map((notice) => (
            <p
              key={notice.kind === 'coupon_removed' ? notice.kind : `${notice.kind}-${notice.productId}`}
              className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn"
            >
              {noticeText(notice)}
            </p>
          ))}
        </div>
        {cart.lines.length === 0 ? (
          <div className="card p-8 text-center">
            <p className="text-muted">Tu carrito está vacío.</p>
            <Link href="/productos" className="btn mt-4">
              Ver agentes
            </Link>
          </div>
        ) : (
          <ul className="card divide-y divide-line">
            {cart.lines.map((line) => (
              <CartLineRow key={line.productId} line={line} onSettled={settle} />
            ))}
          </ul>
        )}
      </section>

      <aside className="card h-fit space-y-5 p-6" aria-label="Resumen">
        <CouponBox couponCode={cart.couponCode} onSettled={settle} />
        <dl className="space-y-2 border-t border-line pt-5 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted">Subtotal</dt>
            <dd className="font-mono">{formatCents(cart.subtotalCents)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted">Descuento</dt>
            <dd className="font-mono text-ok">
              {cart.discountCents > 0 ? `− ${formatCents(cart.discountCents)}` : formatCents(0)}
            </dd>
          </div>
          <div className="flex justify-between border-t border-line pt-3 text-base font-semibold">
            <dt>Total</dt>
            <dd className="font-mono">{formatCents(cart.totalCents)}</dd>
          </div>
        </dl>
        {cart.lines.length > 0 ? (
          <Link href="/checkout" className="btn w-full">
            Ir al checkout
          </Link>
        ) : (
          <button type="button" className="btn w-full" disabled>
            Ir al checkout
          </button>
        )}
      </aside>
    </div>
  );
}
