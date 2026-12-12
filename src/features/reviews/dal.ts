import 'server-only';

import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import { db } from '@/db/client';
import { products, reviews } from '@/db/schema';
import { appError, type AppError } from '@/lib/errors';
import { err, ok, type Result } from '@/lib/result';

import type { AdminReviewDto, ReviewDto } from './dto';

const PUBLIC_REVIEWS_LIMIT = 50;
const ADMIN_REVIEWS_LIMIT = 200;

const reviewColumns = {
  id: reviews.id,
  authorName: reviews.authorName,
  body: reviews.body,
  createdAt: reviews.createdAt,
};

export async function listReviewsForProduct(productId: string): Promise<ReviewDto[]> {
  return db
    .select(reviewColumns)
    .from(reviews)
    .where(eq(reviews.productId, productId))
    .orderBy(desc(reviews.createdAt))
    .limit(PUBLIC_REVIEWS_LIMIT);
}

export async function getReviewByUser(userId: string, productId: string): Promise<ReviewDto | null> {
  const [row] = await db
    .select(reviewColumns)
    .from(reviews)
    .where(and(eq(reviews.userId, userId), eq(reviews.productId, productId)))
    .limit(1);
  return row ?? null;
}

type InsertedReviewRow = {
  id: string;
  author_name: string;
  body: string;
  created_at_iso: string;
};

export async function createReview(
  userId: string,
  input: { productId: string; body: string; authorName: string },
): Promise<Result<ReviewDto, AppError>> {
  // Una sola sentencia: la unicidad la garantiza reviews_product_user_unique, no un select previo.
  // created_at vuelve como ISO explícito porque el driver no parsea timestamps en queries crudas.
  const inserted = await db.execute<InsertedReviewRow>(sql`
    insert into reviews (product_id, user_id, author_name, body)
    select p.id, ${userId}::text, ${input.authorName}::varchar, ${input.body}::text
    from products p
    where p.id = ${input.productId}::uuid and p.status = 'published' and p.deleted_at is null
    on conflict (product_id, user_id) do nothing
    returning id, author_name, body,
      to_char(created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at_iso`);

  const row = inserted.rows[0];
  if (row) {
    return ok({
      id: row.id,
      authorName: row.author_name,
      body: row.body,
      createdAt: new Date(row.created_at_iso),
    });
  }

  const [publicProduct] = await db
    .select({ id: products.id })
    .from(products)
    .where(
      and(
        eq(products.id, input.productId),
        eq(products.status, 'published'),
        isNull(products.deletedAt),
      ),
    )
    .limit(1);
  return err(appError(publicProduct ? 'CONFLICT' : 'NOT_FOUND'));
}

// Solo desde páginas o componentes que ya pasaron por requireAdmin(). `actor` deja constancia
// de eso en el tipo cuando el llamador lo tiene a mano.
export async function listReviewsForAdmin(
  actor?: { userId: string; role: 'admin' },
  page = 1,
): Promise<AdminReviewDto[]> {
  void actor;
  const safePage = Number.isInteger(page) && page >= 1 && page <= 500 ? page : 1;
  return db
    .select({
      ...reviewColumns,
      productId: reviews.productId,
      productName: products.name,
      userId: reviews.userId,
    })
    .from(reviews)
    .innerJoin(products, eq(products.id, reviews.productId))
    .orderBy(desc(reviews.createdAt))
    .limit(ADMIN_REVIEWS_LIMIT)
    .offset((safePage - 1) * ADMIN_REVIEWS_LIMIT);
}
