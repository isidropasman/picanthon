import Image from 'next/image';
import Link from 'next/link';
import { formatDateTime } from '@/features/admin/format';
import { listProductsForAdmin } from '@/features/admin/products-dal';
import { parseAdminListQuery } from '@/features/admin/schemas';
import { categoryLabel } from '@/features/catalog/categories';
import { Pagination } from '@/features/catalog/components/pagination';
import { requireAdmin } from '@/lib/auth/session';
import { formatCents } from '@/lib/money';

export default async function AdminProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requireAdmin();
  const { page } = parseAdminListQuery(await searchParams);
  const list = await listProductsForAdmin(admin, page);

  return (
    <div className="page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">Agentes</h1>
          <p className="mt-1 text-sm text-muted">{list.total} en total, incluidos los borradores.</p>
        </div>
        <Link href="/admin/productos/nuevo" className="btn">
          Nuevo agente
        </Link>
      </div>

      <div className="card mt-8 overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="border-b border-line font-mono text-xs uppercase tracking-wider text-muted">
            <tr>
              <th scope="col" className="px-4 py-3 font-normal">Agente</th>
              <th scope="col" className="px-4 py-3 font-normal">Empresa</th>
              <th scope="col" className="px-4 py-3 text-right font-normal">Precio</th>
              <th scope="col" className="px-4 py-3 text-right font-normal">Stock</th>
              <th scope="col" className="px-4 py-3 font-normal">Estado</th>
              <th scope="col" className="px-4 py-3 font-normal">Actualizado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {list.items.map((product) => (
              <tr key={product.id}>
                <td className="px-4 py-3">
                  <Link
                    href={`/admin/productos/${product.id}`}
                    prefetch={false}
                    className="flex items-center gap-3 font-medium hover:text-chili"
                  >
                    <span className="relative h-9 w-12 shrink-0 overflow-hidden rounded bg-raised">
                      <Image src={product.imageUrl} alt="" fill sizes="48px" className="object-cover" />
                    </span>
                    {product.name}
                  </Link>
                </td>
                <td className="px-4 py-3 text-muted">{categoryLabel(product.category)}</td>
                <td className="px-4 py-3 text-right font-mono">{formatCents(product.priceCents)}</td>
                <td className="px-4 py-3 text-right font-mono">{product.stock}</td>
                <td className={`px-4 py-3 ${product.status === 'published' ? 'text-ok' : 'text-warn'}`}>
                  {product.status === 'published' ? 'Publicado' : 'Borrador'}
                </td>
                <td className="px-4 py-3 text-muted">{formatDateTime(product.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.items.length === 0 ? <p className="p-8 text-center text-muted">No hay agentes en esta página.</p> : null}
      </div>

      <Pagination
        page={list.page}
        totalPages={list.totalPages}
        hrefFor={(target) => (target > 1 ? `/admin/productos?pagina=${target}` : '/admin/productos')}
      />
    </div>
  );
}
