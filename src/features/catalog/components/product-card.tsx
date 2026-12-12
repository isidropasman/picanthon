import Image from 'next/image';
import Link from 'next/link';
import { CATEGORY_INFO } from '@/features/catalog/categories';
import type { ProductCardDto } from '@/features/catalog/dto';
import { formatCents } from '@/lib/money';

export function ProductCard({ product, priority = false }: { product: ProductCardDto; priority?: boolean }) {
  const category = CATEGORY_INFO[product.category];
  return (
    <li className="group relative flex flex-col overflow-hidden rounded-lg border border-line bg-surface transition hover:border-muted focus-within:border-chili">
      <div className="relative aspect-[4/3] overflow-hidden bg-raised">
        <Image
          src={product.imageUrl}
          alt=""
          fill
          sizes="(min-width: 1024px) 280px, (min-width: 640px) 45vw, 92vw"
          priority={priority}
          className="object-cover transition duration-300 group-hover:scale-[1.03]"
        />
        {product.inStock ? null : (
          <span className="absolute left-3 top-3 rounded bg-ink/85 px-2 py-1 font-mono text-[11px] uppercase tracking-wider text-warn">
            Sin stock
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-muted">
          <span className={`h-1.5 w-1.5 rounded-full ${category.accent}`} aria-hidden="true" />
          {category.label}
        </p>
        <h3 className="text-base font-semibold leading-snug">
          {/* prefetch apagado: 12 tarjetas precargadas gastarían el rate limit de búsqueda de un usuario real. */}
          <Link
            href={`/productos/${product.id}`}
            prefetch={false}
            className="outline-none after:absolute after:inset-0"
          >
            {product.name}
          </Link>
        </h3>
        <p className="mt-auto pt-2 font-mono text-sm text-paper">{formatCents(product.priceCents)}</p>
      </div>
    </li>
  );
}

export function ProductGrid({ products }: { products: ProductCardDto[] }) {
  return (
    <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
      {products.map((product, index) => (
        <ProductCard key={product.id} product={product} priority={index < 4} />
      ))}
    </ul>
  );
}
