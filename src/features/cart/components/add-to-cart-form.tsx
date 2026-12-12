'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useAction } from 'next-safe-action/hooks';
import { addCartItem } from '@/features/cart/actions';
import { unwrapAction } from '@/lib/action-result';
import type { AppError } from '@/lib/errors';
import { MAX_QTY_PER_LINE } from '@/lib/money';

type Feedback = { kind: 'idle' } | { kind: 'added' } | { kind: 'error'; error: AppError };

export function AddToCartForm({ productId, maxQty }: { productId: string; maxQty: number }) {
  const { executeAsync, isPending } = useAction(addCartItem);
  const [qty, setQty] = useState(1);
  const [feedback, setFeedback] = useState<Feedback>({ kind: 'idle' });
  const limit = Math.min(Math.floor(maxQty), MAX_QTY_PER_LINE);

  if (!(limit >= 1)) {
    return <p className="text-sm text-muted">Sin stock por ahora.</p>;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = unwrapAction(await executeAsync({ productId, qty }));
    setFeedback(result.ok ? { kind: 'added' } : { kind: 'error', error: result.error });
  }

  return (
    <div className="space-y-3">
      <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="add-to-cart-qty" className="label">
            Cantidad
          </label>
          <select
            id="add-to-cart-qty"
            className="field w-24"
            value={qty}
            onChange={(event) => setQty(Number.parseInt(event.target.value, 10))}
            disabled={isPending}
          >
            {Array.from({ length: limit }, (_, index) => index + 1).map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn" disabled={isPending}>
          {isPending ? 'Agregando…' : 'Agregar al carrito'}
        </button>
      </form>
      <div aria-live="polite">
        {feedback.kind === 'added' ? (
          <p className="notice-ok">
            Listo, lo sumamos a tu carrito.{' '}
            <Link href="/carrito" className="font-semibold underline">
              Ver carrito
            </Link>
          </p>
        ) : null}
        {feedback.kind === 'error' ? (
          <p className="notice-error">
            {feedback.error.message}
            {feedback.error.code === 'UNAUTHENTICATED' ? (
              <>
                {' '}
                <Link href="/ingresar" className="font-semibold underline">
                  Ingresar
                </Link>
              </>
            ) : null}
          </p>
        ) : null}
      </div>
    </div>
  );
}
