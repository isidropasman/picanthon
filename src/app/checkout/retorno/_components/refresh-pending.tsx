'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

const INTERVAL_MS = 3000;
const MAX_REFRESHES = 20;

export function RefreshPending() {
  const router = useRouter();
  const [exhausted, setExhausted] = useState(false);

  useEffect(() => {
    let count = 0;
    const timer = setInterval(() => {
      count += 1;
      router.refresh();
      if (count >= MAX_REFRESHES) {
        clearInterval(timer);
        setExhausted(true);
      }
    }, INTERVAL_MS);
    return () => clearInterval(timer);
  }, [router]);

  return (
    <p className="text-sm text-muted" aria-live="polite">
      {exhausted
        ? 'La confirmación está tardando más de lo normal. Podés ver el estado en Mis pedidos.'
        : 'Esta página se actualiza sola.'}
    </p>
  );
}
