import { z } from 'zod';
import { PRODUCT_CATEGORIES, type ProductCategory } from '@/db/schema';

export const SORTS = ['recientes', 'precio_asc', 'precio_desc', 'nombre'] as const;
export type CatalogSort = (typeof SORTS)[number];

export const PAGE_SIZE = 12;
export const MAX_PAGE = 50;
export const MAX_Q = 64;

export type CatalogQuery = {
  q?: string;
  category?: ProductCategory;
  sort: CatalogSort;
  page: number;
};

// ?q=a&q=b llega como array: se trata como ausente (parameter pollution).
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

// Postgres rechaza \0 en text: los caracteres de control se neutralizan antes de la query.
const cleanQuery = (v: string) =>
  Array.from(
    v
      .normalize('NFKC')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .trim(),
  )
    .slice(0, MAX_Q)
    .join('');

// No estricto a propósito: en una página los parámetros desconocidos se ignoran.
export const catalogQuerySchema = z.object({
  q: z.string().transform(cleanQuery).pipe(z.string().min(1)).optional().catch(undefined),
  categoria: z.enum(PRODUCT_CATEGORIES).optional().catch(undefined),
  orden: z.enum(SORTS).catch('recientes'),
  pagina: z
    .string()
    .regex(/^[1-9]\d?$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(MAX_PAGE))
    .catch(1),
});

export function parseCatalogQuery(sp: Record<string, string | string[] | undefined>): CatalogQuery {
  const r = catalogQuerySchema.parse({
    q: one(sp.q),
    categoria: one(sp.categoria),
    orden: one(sp.orden),
    pagina: one(sp.pagina),
  });
  return { q: r.q, category: r.categoria, sort: r.orden, page: r.pagina };
}

export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export const productIdSchema = z.uuid();
