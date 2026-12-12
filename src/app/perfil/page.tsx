import type { Metadata } from 'next';
import Link from 'next/link';
import { z } from 'zod';
import { ProfileForm } from '@/features/profile/components/profile-form';
import { getProfile } from '@/features/profile/dal';
import { requireUser } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Perfil' };

// Solo se reconoce el literal: el valor del query nunca se usa como destino de un link.
const originSchema = z.enum(['checkout']);

export default async function PerfilPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const [profile, query] = await Promise.all([getProfile(user.userId), searchParams]);
  const fromCheckout = originSchema.safeParse(query.desde).success;

  return (
    <div className="page max-w-2xl space-y-8">
      <header className="space-y-2">
        <p className="eyebrow">Tu cuenta</p>
        <h1 className="page-title">Perfil</h1>
        <p className="text-sm text-muted">
          {fromCheckout && !profile
            ? 'Necesitamos una dirección de envío antes de que puedas pagar.'
            : 'Esta dirección se copia en cada pedido al momento de comprar. Cambiarla no modifica pedidos anteriores.'}
        </p>
      </header>

      <ProfileForm initial={profile} fromCheckout={fromCheckout} />

      <Link href="/pedidos" className="btn-ghost">
        Ver mis pedidos
      </Link>
    </div>
  );
}
