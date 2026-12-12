'use client';

import { useState } from 'react';
import { useClerk } from '@clerk/nextjs';
import { signOutAction } from '@/lib/auth/sign-out-action';

export function SignOutButton() {
  const { signOut } = useClerk();
  const [pending, setPending] = useState(false);

  // Sin useTransition ni form action: la redirección de Clerk espera a que React cierre las
  // transiciones abiertas, y una transición que a su vez espera a signOut no termina nunca.
  async function handleSignOut() {
    setPending(true);
    try {
      await signOutAction();
      await signOut({ redirectUrl: '/' });
    } finally {
      setPending(false);
    }
  }

  return (
    <button
      type="button"
      className="text-sm text-muted transition hover:text-paper"
      disabled={pending}
      onClick={handleSignOut}
    >
      {pending ? 'Cerrando…' : 'Cerrar sesión'}
    </button>
  );
}
