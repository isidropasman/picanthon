import Link from 'next/link';
import { PRODUCT_CATEGORIES } from '@/db/schema';
import { CATEGORY_INFO } from '@/features/catalog/categories';
import { MAX_Q, type CatalogQuery, type CatalogSort } from '@/features/catalog/schemas';

const SORT_LABELS: Record<CatalogSort, string> = {
  recientes: 'Más recientes',
  precio_asc: 'Precio: menor a mayor',
  precio_desc: 'Precio: mayor a menor',
  nombre: 'Nombre (A-Z)',
};

export function catalogHref(query: Partial<CatalogQuery>): string {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.category) params.set('categoria', query.category);
  if (query.sort && query.sort !== 'recientes') params.set('orden', query.sort);
  if (query.page && query.page > 1) params.set('pagina', String(query.page));
  const search = params.toString();
  return search ? `/productos?${search}` : '/productos';
}

const chip = (active: boolean) =>
  `rounded-full border px-3 py-1.5 text-sm transition ${
    active ? 'border-chili bg-chili/10 text-paper' : 'border-line text-muted hover:border-muted hover:text-paper'
  }`;

// Formulario GET sin JavaScript: buscar, filtrar y ordenar son navegaciones comunes.
export function CatalogFilters({ query }: { query: CatalogQuery }) {
  return (
    <div className="flex flex-col gap-4">
      <form action="/productos" method="get" role="search" className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label htmlFor="catalog-q" className="label">
            Buscar
          </label>
          <input
            id="catalog-q"
            name="q"
            type="search"
            defaultValue={query.q ?? ''}
            maxLength={MAX_Q}
            placeholder="Triager, phishing, conciliación…"
            autoComplete="off"
            className="field"
          />
        </div>
        <div className="sm:w-56">
          <label htmlFor="catalog-orden" className="label">
            Orden
          </label>
          <select id="catalog-orden" name="orden" defaultValue={query.sort} className="field">
            {Object.entries(SORT_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {query.category ? <input type="hidden" name="categoria" value={query.category} /> : null}
        <button type="submit" className="btn">
          Buscar
        </button>
      </form>

      <nav aria-label="Filtrar por empresa" className="flex flex-wrap gap-2">
        <Link
          href={catalogHref({ q: query.q, sort: query.sort })}
          prefetch={false}
          aria-current={query.category ? undefined : 'true'}
          className={chip(!query.category)}
        >
          Todos
        </Link>
        {PRODUCT_CATEGORIES.map((category) => (
          <Link
            key={category}
            href={catalogHref({ q: query.q, sort: query.sort, category })}
            prefetch={false}
            aria-current={query.category === category ? 'true' : undefined}
            className={chip(query.category === category)}
          >
            {CATEGORY_INFO[category].label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
