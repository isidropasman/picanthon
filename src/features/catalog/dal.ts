import 'server-only';
import { and, asc, count, desc, eq, ilike, isNull, or, type SQL } from 'drizzle-orm';
import { db } from '@/db/client';
import { products } from '@/db/schema';
import type { CatalogPageDto, ProductDetailDto } from '@/features/catalog/dto';
import { escapeLike, PAGE_SIZE, type CatalogQuery, type CatalogSort } from '@/features/catalog/schemas';

// Única definición de "visible para el cliente". Carrito y checkout la importan de acá.
export function publicProduct(): SQL {
  return and(eq(products.status, 'published'), isNull(products.deletedAt)) as SQL;
}

const ORDER_BY = {
  recientes: [desc(products.createdAt), desc(products.id)],
  precio_asc: [asc(products.priceCents), asc(products.id)],
  precio_desc: [desc(products.priceCents), asc(products.id)],
  nombre: [asc(products.name), asc(products.id)],
} satisfies Record<CatalogSort, SQL[]>;

export async function listPublicProducts(query: CatalogQuery): Promise<CatalogPageDto> {
  const pattern = query.q ? `%${escapeLike(query.q)}%` : null;
  const where = and(
    publicProduct(),
    query.category ? eq(products.category, query.category) : undefined,
    pattern ? or(ilike(products.name, pattern), ilike(products.description, pattern)) : undefined,
  );

  const [rows, totals] = await Promise.all([
    db
      .select({
        id: products.id,
        name: products.name,
        priceCents: products.priceCents,
        imageUrl: products.imageUrl,
        category: products.category,
        stock: products.stock,
      })
      .from(products)
      .where(where)
      .orderBy(...ORDER_BY[query.sort])
      .limit(PAGE_SIZE)
      .offset((query.page - 1) * PAGE_SIZE),
    db.select({ total: count() }).from(products).where(where),
  ]);

  const total = totals[0]?.total ?? 0;
  return {
    items: rows.map((r) => ({
      id: r.id,
      name: r.name,
      priceCents: r.priceCents,
      imageUrl: r.imageUrl,
      category: r.category,
      inStock: r.stock > 0,
    })),
    page: query.page,
    totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    total,
  };
}

export async function getPublicProduct(id: string): Promise<ProductDetailDto | null> {
  const rows = await db
    .select({
      id: products.id,
      name: products.name,
      description: products.description,
      priceCents: products.priceCents,
      stock: products.stock,
      imageUrl: products.imageUrl,
      category: products.category,
    })
    .from(products)
    .where(and(eq(products.id, id), publicProduct()))
    .limit(1);
  return rows[0] ?? null;
}
