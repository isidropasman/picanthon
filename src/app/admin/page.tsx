import Link from 'next/link';
import { requireAdmin } from '@/lib/auth/session';

const SECTIONS = [
  { href: '/admin/productos', title: 'Agentes', text: 'Alta, edición, precio, stock y borrado.' },
  { href: '/admin/pedidos', title: 'Pedidos', text: 'Todos los pedidos de todos los clientes.' },
  { href: '/admin/resenas', title: 'Reseñas', text: 'Lo que escribieron los clientes, solo lectura.' },
];

export default async function AdminHomePage() {
  await requireAdmin();
  return (
    <div className="page">
      <h1 className="page-title">Administración</h1>
      <ul className="mt-8 grid gap-4 sm:grid-cols-3">
        {SECTIONS.map((section) => (
          <li key={section.href}>
            <Link href={section.href} className="card flex h-full flex-col gap-2 p-5 transition hover:border-muted">
              <span className="text-lg font-semibold">{section.title}</span>
              <span className="text-sm text-muted">{section.text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
