import Link from 'next/link';

const LINKS = [
  { href: '/admin', label: 'Resumen' },
  { href: '/admin/productos', label: 'Agentes' },
  { href: '/admin/pedidos', label: 'Pedidos' },
  { href: '/admin/resenas', label: 'Reseñas' },
];

export function AdminNav() {
  return (
    <nav aria-label="Administración" className="border-b border-line bg-surface">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-5 px-4 py-3 sm:px-6">
        <span className="eyebrow">Admin</span>
        {LINKS.map((link) => (
          <Link key={link.href} href={link.href} className="text-sm text-muted transition hover:text-paper">
            {link.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
