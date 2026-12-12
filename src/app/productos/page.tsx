import type { Metadata } from 'next';
import Link from 'next/link';
import { CATEGORY_INFO } from '@/features/catalog/categories';
import { CatalogFilters, catalogHref } from '@/features/catalog/components/catalog-filters';
import { Pagination } from '@/features/catalog/components/pagination';
import { ProductGrid } from '@/features/catalog/components/product-card';
import { listPublicProducts } from '@/features/catalog/dal';
import { parseCatalogQuery } from '@/features/catalog/schemas';

export const metadata: Metadata = { title: 'Agentes' };

export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = parseCatalogQuery(await searchParams);
  const catalog = await listPublicProducts(query);
  const filtered = Boolean(query.q || query.category);

  return (
    <div className="page">
      <p className="eyebrow">Catálogo</p>
      <h1 className="page-title mt-2">
        {query.category ? `Agentes inspirados en ${CATEGORY_INFO[query.category].label}` : 'Todos los agentes'}
      </h1>
      {query.category ? <p className="mt-2 text-muted">{CATEGORY_INFO[query.category].focus}.</p> : null}

      <div className="mt-8">
        <CatalogFilters query={query} />
      </div>

      <p className="mt-8 text-sm text-muted" role="status">
        {catalog.total === 1 ? '1 agente' : `${catalog.total} agentes`}
        {query.q ? (
          <>
            {' '}
            para <span className="font-medium text-paper">“{query.q}”</span>
          </>
        ) : null}
      </p>

      {catalog.items.length > 0 ? (
        <div className="mt-4">
          <ProductGrid products={catalog.items} />
        </div>
      ) : (
        <div className="card mt-4 p-10 text-center">
          <p className="text-lg font-medium">Sin resultados</p>
          <p className="mt-2 text-sm text-muted">
            {filtered ? 'Probá con otra palabra o quitá los filtros.' : 'Todavía no hay agentes publicados.'}
          </p>
          {filtered ? (
            <Link href="/productos" prefetch={false} className="btn-ghost mt-6">
              Ver todos los agentes
            </Link>
          ) : null}
        </div>
      )}

      <Pagination
        page={catalog.page}
        totalPages={catalog.totalPages}
        hrefFor={(page) => catalogHref({ ...query, page })}
      />
    </div>
  );
}
