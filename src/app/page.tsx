import Link from 'next/link';
import { PRODUCT_CATEGORIES } from '@/db/schema';
import { CATEGORY_INFO } from '@/features/catalog/categories';
import { catalogHref } from '@/features/catalog/components/catalog-filters';
import { ProductGrid } from '@/features/catalog/components/product-card';
import { listPublicProducts } from '@/features/catalog/dal';
import { MAX_Q } from '@/features/catalog/schemas';

const FEATURED = 8;

export default async function HomePage() {
  const catalog = await listPublicProducts({ sort: 'recientes', page: 1 });
  const featured = catalog.items.slice(0, FEATURED);

  return (
    <>
      <section className="border-b border-line">
        <div className="page grid gap-10 py-14 lg:grid-cols-[1.2fr_1fr] lg:items-end lg:py-20">
          <div>
            <p className="eyebrow">Picanthon 2026</p>
            <h1 className="mt-4 max-w-xl text-4xl font-semibold leading-[1.05] tracking-tight sm:text-5xl">
              Contratá un agente de IA que ya sabe hacer el trabajo<span className="text-chili">.</span>
            </h1>
            <p className="mt-5 max-w-lg text-base leading-relaxed text-muted">
              {catalog.total} agentes listos para sumar a tu equipo: priorizan vulnerabilidades, entrenan a tu gente
              contra el phishing, concilian cobros y preparan tu pitch.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/productos" className="btn">
                Ver todos los agentes
              </Link>
              <Link href={catalogHref({ category: 'faraday' })} className="btn-ghost" prefetch={false}>
                Empezar por seguridad
              </Link>
            </div>
          </div>
          <form action="/productos" method="get" role="search" className="card p-5">
            <label htmlFor="home-q" className="label">
              ¿Qué necesitás resolver?
            </label>
            <div className="flex gap-2">
              <input
                id="home-q"
                name="q"
                type="search"
                maxLength={MAX_Q}
                placeholder="phishing, pentest, cobros…"
                autoComplete="off"
                className="field"
              />
              <button type="submit" className="btn shrink-0">
                Buscar
              </button>
            </div>
          </form>
        </div>
      </section>

      <section className="page" aria-labelledby="destacados">
        <div className="mb-6 flex items-end justify-between gap-4">
          <div>
            <p className="eyebrow">Recién llegados</p>
            <h2 id="destacados" className="mt-2 text-2xl font-semibold tracking-tight">
              Agentes destacados
            </h2>
          </div>
          <Link href="/productos" className="text-sm text-muted transition hover:text-paper">
            Ver catálogo completo →
          </Link>
        </div>
        {featured.length > 0 ? (
          <ProductGrid products={featured} />
        ) : (
          <p className="card p-8 text-center text-muted">Todavía no hay agentes publicados.</p>
        )}
      </section>

      <section className="page pt-0" aria-labelledby="por-empresa">
        <p className="eyebrow">Por empresa</p>
        <h2 id="por-empresa" className="mt-2 text-2xl font-semibold tracking-tight">
          Inspirados en quienes hacen la Picanthon
        </h2>
        <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          {PRODUCT_CATEGORIES.map((category, index) => {
            const info = CATEGORY_INFO[category];
            return (
              <li key={category} className={index < 2 ? 'lg:col-span-3' : 'lg:col-span-2'}>
                <Link
                  href={catalogHref({ category })}
                  prefetch={false}
                  className="card group flex h-full flex-col gap-2 p-5 transition hover:border-muted"
                >
                  <span className={`h-1 w-10 rounded-full ${info.accent}`} aria-hidden="true" />
                  <span className={`mt-2 font-semibold tracking-tight ${index < 2 ? 'text-2xl' : 'text-lg'}`}>
                    {info.label}
                  </span>
                  <span className="text-sm text-muted">{info.focus}</span>
                  <span className="mt-auto pt-3 font-mono text-xs uppercase tracking-wider text-muted transition group-hover:text-chili">
                    Ver agentes →
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
