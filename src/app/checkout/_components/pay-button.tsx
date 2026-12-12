'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { startCheckoutAction } from '@/features/checkout/actions';
import { unwrapAction } from '@/lib/action-result';
import type { AppError } from '@/lib/errors';

const CHECKOUT_ORIGIN = 'https://checkout.stripe.com';

export function PayButton({ label }: { label: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<AppError | null>(null);

  function pay() {
    setError(null);
    startTransition(async () => {
      const result = unwrapAction(await startCheckoutAction({}));
      if (!result.ok) {
        setError(result.error);
        router.refresh();
        return;
      }
      // Segunda barrera: el servidor ya validó el host; el navegador solo sale hacia la pasarela.
      if (!URL.canParse(result.value.checkoutUrl) || new URL(result.value.checkoutUrl).origin !== CHECKOUT_ORIGIN) {
        setError({ code: 'INTERNAL', message: 'Ocurrió un error. Volvé a intentarlo en unos minutos.' });
        return;
      }
      window.location.assign(result.value.checkoutUrl);
    });
  }

  return (
    <div className="space-y-3">
      {error && (
        <div role="alert" className="notice-error space-y-1">
          <p>{error.message}</p>
          {error.code === 'PROFILE_REQUIRED' && (
            <Link href="/perfil?desde=checkout" className="underline">
              Completar perfil
            </Link>
          )}
          {(error.code === 'CART_CHANGED' || error.code === 'OUT_OF_STOCK' || error.code === 'COUPON_INVALID') && (
            <Link href="/carrito" className="underline">
              Revisar carrito
            </Link>
          )}
        </div>
      )}
      <button type="button" className="btn w-full" onClick={pay} disabled={pending}>
        {pending ? 'Redirigiendo al pago…' : label}
      </button>
      <p className="text-xs text-muted">
        El pago se hace en la página segura de Stripe. Acá nunca te pedimos datos de tarjeta.
      </p>
    </div>
  );
}
