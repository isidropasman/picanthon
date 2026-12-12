'use client';

import { useTransition } from 'react';
import { useClerk } from '@clerk/nextjs';
import { signOutAction } from '@/lib/auth/sign-out-action';

export function SignOutButton() {
  const { signOut } = useClerk();
  const [pending, start] = useTransition();

  return (
    <form
      action={() =>
        start(async () => {
          await signOutAction();
          await signOut({ redirectUrl: '/' });
        })
      }
    >
      <button type="submit" className="text-sm text-muted transition hover:text-paper" disabled={pending}>
        {pending ? 'Cerrando…' : 'Cerrar sesión'}
      </button>
    </form>
  );
}
