import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AddToCartForm } from '@/features/cart/components/add-to-cart-form';
import { CATEGORY_INFO } from '@/features/catalog/categories';
import { catalogHref } from '@/features/catalog/components/catalog-filters';
import { getPublicProduct } from '@/features/catalog/dal';
import { productIdSchema } from '@/features/catalog/schemas';
import { ReviewsSection } from '@/features/reviews/components/reviews-section';
import { formatCents, MAX_QTY_PER_LINE } from '@/lib/money';

export const metadata: Metadata = { title: 'Agente' };

function stockLabel(stock: number): { text: string; tone: string } {
  if (stock === 0) return { text: 'Sin stock', tone: 'text-warn' };
  if (stock === 1) return { text: 'Queda 1 disponible', tone: 'text-warn' };
  return { text: `${stock} disponibles`, tone: 'text-ok' };
}

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = productIdSchema.safeParse((await params).id);
  if (!parsed.success) notFound();
  const product = await getPublicProduct(parsed.data);
  if (!product) notFound();

  const category = CATEGORY_INFO[product.category];
  const stock = stockLabel(product.stock);

  return (
    <div className="page">
      <nav aria-label="Ruta" className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted">
        <Link href="/productos" prefetch={false} className="transition hover:text-paper">
          Agentes
        </Link>
        <span aria-hidden="true">/</span>
        <Link
          href={catalogHref({ category: product.category })}
          prefetch={false}
          className="transition hover:text-paper"
        >
          {category.label}
        </Link>
      </nav>

      <div className="mt-6 grid gap-10 lg:grid-cols-[1.1fr_1fr]">
        <div className="relative aspect-[4/3] overflow-hidden rounded-lg border border-line bg-raised">
          <Image
            src={product.imageUrl}
            alt={`Portada del agente ${product.name}`}
            fill
            priority
            sizes="(min-width: 1024px) 560px, 92vw"
            className="object-cover"
          />
        </div>

        <div className="flex flex-col">
          <p className="flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-muted">
            <span className={`h-1.5 w-1.5 rounded-full ${category.accent}`} aria-hidden="true" />
            Inspirado en {category.label}
          </p>
          <h1 className="mt-3 text-4xl font-semibold leading-tight tracking-tight">{product.name}</h1>
          <p className="mt-5 whitespace-pre-line leading-relaxed text-muted">{product.description}</p>

          <div className="card mt-8 p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <p className="font-mono text-3xl font-semibold">{formatCents(product.priceCents)}</p>
              <p className={`font-mono text-xs uppercase tracking-wider ${stock.tone}`}>{stock.text}</p>
            </div>
            <div className="mt-5">
              {product.stock > 0 ? (
                <AddToCartForm productId={product.id} maxQty={Math.min(product.stock, MAX_QTY_PER_LINE)} />
              ) : (
                <p className="rounded-md border border-line px-3 py-2 text-sm text-muted">
                  Sin stock por ahora. Volvé a pasar en unos días.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-14 border-t border-line pt-10">
        <ReviewsSection productId={product.id} />
      </div>
    </div>
  );
}
