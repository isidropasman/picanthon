import Link from 'next/link';
import { SignOutButton } from '@/components/sign-out-button';
import { getSessionUser } from '@/lib/auth/session';

const linkClass = 'text-sm text-muted transition hover:text-paper';

export async function SiteHeader() {
  const user = await getSessionUser();

  return (
    <header className="border-b border-line">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <Link href="/" className="font-mono text-sm font-semibold uppercase tracking-widest">
          Agentería<span className="text-chili">.</span>
        </Link>
        <nav className="flex flex-wrap items-center gap-5" aria-label="Principal">
          <Link href="/productos" className={linkClass}>
            Agentes
          </Link>
          {user ? (
            <>
              <Link href="/carrito" className={linkClass}>
                Carrito
              </Link>
              <Link href="/pedidos" className={linkClass}>
                Mis pedidos
              </Link>
              <Link href="/perfil" className={linkClass}>
                Perfil
              </Link>
              {user.role === 'admin' ? (
                <Link href="/admin" className="text-sm text-chili transition hover:text-paper">
                  Admin
                </Link>
              ) : null}
              <SignOutButton />
            </>
          ) : (
            <>
              <Link href="/ingresar" className={linkClass}>
                Ingresar
              </Link>
              <Link href="/registro" className="btn">
                Crear cuenta
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
