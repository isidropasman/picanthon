import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { listAuditForProduct } from '@/features/admin/audit';
import {
  AdjustStockForm,
  ChangePriceForm,
  DeleteProductForm,
  UpdateProductForm,
} from '@/features/admin/components/product-forms';
import type { AuditEntryDto, ProductAuditSnapshot } from '@/features/admin/dto';
import { formatDateTime } from '@/features/admin/format';
import { getProductForAdmin } from '@/features/admin/products-dal';
import { categoryLabel } from '@/features/catalog/categories';
import { requireAdmin } from '@/lib/auth/session';
import { formatCents } from '@/lib/money';

const ACTION_LABELS: Record<string, string> = {
  'product.create': 'Alta',
  'product.update': 'Edición',
  'product.price_change': 'Cambio de precio',
  'product.delete': 'Borrado',
};

const describe = (s: ProductAuditSnapshot): Record<string, string> => ({
  Nombre: s.name,
  Precio: formatCents(s.priceCents),
  Stock: String(s.stock),
  Empresa: categoryLabel(s.category),
  Estado: s.status === 'published' ? 'Publicado' : 'Borrador',
  Imagen: s.imageUrl.slice(s.imageUrl.lastIndexOf('/') + 1),
});

function changes(entry: AuditEntryDto): string[] {
  if (!entry.before || !entry.after) return [];
  const before = describe(entry.before);
  const after = describe(entry.after);
  return Object.keys(after)
    .filter((key) => before[key] !== after[key])
    .map((key) => `${key}: ${before[key]} → ${after[key]}`);
}

export default async function AdminProductPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  const parsed = z.uuid().safeParse((await params).id);
  if (!parsed.success) notFound();
  const product = await getProductForAdmin(admin, parsed.data);
  if (!product) notFound();
  const audit = await listAuditForProduct(admin, product.id);

  return (
    <div className="page max-w-3xl">
      <Link href="/admin/productos" className="font-mono text-xs text-muted hover:text-paper">
        ← Agentes
      </Link>
      <h1 className="page-title mt-3">{product.name}</h1>
      <p className="mt-1 text-sm text-muted">
        {product.status === 'published' ? 'Publicado' : 'Borrador'} · actualizado {formatDateTime(product.updatedAt)}
      </p>

      {/* key con updatedAt: después de guardar, los formularios vuelven a montarse con los valores nuevos. */}
      <div className="mt-8 flex flex-col gap-6" key={product.updatedAt.toISOString()}>
        <UpdateProductForm product={product} />
        <div className="grid gap-6 sm:grid-cols-2">
          <ChangePriceForm id={product.id} priceCents={product.priceCents} />
          <AdjustStockForm id={product.id} stock={product.stock} />
        </div>
        <DeleteProductForm id={product.id} />
      </div>

      <section className="mt-12" aria-labelledby="historial">
        <h2 id="historial" className="text-lg font-semibold">
          Historial de cambios
        </h2>
        {audit.length === 0 ? (
          <p className="mt-3 text-sm text-muted">Sin cambios registrados.</p>
        ) : (
          <ol className="card mt-4 divide-y divide-line">
            {audit.map((entry) => (
              <li key={entry.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{ACTION_LABELS[entry.action] ?? entry.action}</span>
                  <span className="font-mono text-xs text-muted">{formatDateTime(entry.createdAt)}</span>
                </div>
                <span className="break-all font-mono text-xs text-muted">{entry.actorUserId}</span>
                {changes(entry).map((line) => (
                  <span key={line} className="break-words text-muted">
                    {line}
                  </span>
                ))}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
