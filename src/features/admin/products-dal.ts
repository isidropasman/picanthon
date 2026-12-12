import 'server-only';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import { db, type Tx } from '@/db/client';
import { products, type ProductCategory } from '@/db/schema';
import { recordAudit } from '@/features/admin/audit';
import type {
  AdminProductDto,
  AdminProductPageDto,
  ProductAuditSnapshot,
  ProductStatus,
} from '@/features/admin/dto';
import { MAX_STOCK } from '@/features/admin/schemas';
import type { AdminUser } from '@/lib/auth/session';
import { appError, type AppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { err, ok, type Result } from '@/lib/result';

export const ADMIN_PAGE_SIZE = 20;

export type CreateProductInput = {
  name: string;
  description: string;
  priceCents: number;
  stock: number;
  category: ProductCategory;
  status: ProductStatus;
  imageUrl: string;
};

export type UpdateProductInput = {
  id: string;
  name: string;
  description: string;
  category: ProductCategory;
  status: ProductStatus;
  imageUrl?: string;
};

const adminColumns = {
  id: products.id,
  name: products.name,
  description: products.description,
  priceCents: products.priceCents,
  stock: products.stock,
  imageUrl: products.imageUrl,
  category: products.category,
  status: products.status,
  updatedAt: products.updatedAt,
};

const notDeleted = (id: string) => and(eq(products.id, id), isNull(products.deletedAt));

const snapshot = (row: ProductAuditSnapshot): ProductAuditSnapshot => ({
  name: row.name,
  priceCents: row.priceCents,
  stock: row.stock,
  category: row.category,
  status: row.status,
  imageUrl: row.imageUrl,
});

async function lockProduct(tx: Tx, id: string): Promise<AdminProductDto | null> {
  const rows = await tx.select(adminColumns).from(products).where(notDeleted(id)).limit(1).for('update');
  return rows[0] ?? null;
}

async function mutation<T>(
  name: string,
  run: (tx: Tx) => Promise<Result<T, AppError>>,
): Promise<Result<T, AppError>> {
  try {
    return await db.transaction(run);
  } catch (cause) {
    logger.error('admin.product_mutation_failed', { mutation: name, cause });
    return err(appError('INTERNAL'));
  }
}

export async function listProductsForAdmin(_actor: AdminUser, page: number): Promise<AdminProductPageDto> {
  const where = isNull(products.deletedAt);
  const [items, totals] = await Promise.all([
    db
      .select(adminColumns)
      .from(products)
      .where(where)
      .orderBy(desc(products.createdAt), desc(products.id))
      .limit(ADMIN_PAGE_SIZE)
      .offset((page - 1) * ADMIN_PAGE_SIZE),
    db.select({ total: count() }).from(products).where(where),
  ]);
  const total = totals[0]?.total ?? 0;
  return { items, page, totalPages: Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE)), total };
}

export async function getProductForAdmin(_actor: AdminUser, id: string): Promise<AdminProductDto | null> {
  const rows = await db.select(adminColumns).from(products).where(notDeleted(id)).limit(1);
  return rows[0] ?? null;
}

export async function createProduct(
  actor: AdminUser,
  input: CreateProductInput,
): Promise<Result<{ id: string }, AppError>> {
  return mutation('create', async (tx) => {
    const [created] = await tx
      .insert(products)
      .values({
        name: input.name,
        description: input.description,
        priceCents: input.priceCents,
        stock: input.stock,
        category: input.category,
        status: input.status,
        imageUrl: input.imageUrl,
      })
      .returning(adminColumns);
    if (!created) throw new Error('El insert de producto no devolvió fila');
    await recordAudit(tx, {
      actorUserId: actor.userId,
      action: 'product.create',
      entityId: created.id,
      before: null,
      after: snapshot(created),
    });
    return ok({ id: created.id });
  });
}

export async function updateProduct(
  actor: AdminUser,
  input: UpdateProductInput,
): Promise<Result<{ id: string }, AppError>> {
  return mutation('update', async (tx) => {
    const current = await lockProduct(tx, input.id);
    if (!current) return err(appError('NOT_FOUND'));
    const [updated] = await tx
      .update(products)
      .set({
        name: input.name,
        description: input.description,
        category: input.category,
        status: input.status,
        ...(input.imageUrl ? { imageUrl: input.imageUrl } : {}),
        updatedAt: new Date(),
      })
      .where(eq(products.id, input.id))
      .returning(adminColumns);
    if (!updated) throw new Error('El update de producto no devolvió fila');
    await recordAudit(tx, {
      actorUserId: actor.userId,
      action: 'product.update',
      entityId: input.id,
      before: snapshot(current),
      after: snapshot(updated),
    });
    return ok({ id: input.id });
  });
}

export async function changeProductPrice(
  actor: AdminUser,
  input: { id: string; priceCents: number },
): Promise<Result<{ id: string }, AppError>> {
  return mutation('price_change', async (tx) => {
    const current = await lockProduct(tx, input.id);
    if (!current) return err(appError('NOT_FOUND'));
    await tx
      .update(products)
      .set({ priceCents: input.priceCents, updatedAt: new Date() })
      .where(eq(products.id, input.id));
    await recordAudit(tx, {
      actorUserId: actor.userId,
      action: 'product.price_change',
      entityId: input.id,
      before: snapshot(current),
      after: snapshot({ ...current, priceCents: input.priceCents }),
    });
    return ok({ id: input.id });
  });
}

// Delta y no valor absoluto: products.stock ya tiene descontadas las reservas de órdenes pending,
// y un absoluto enviado desde un formulario viejo pisaría una reserva concurrente.
export async function adjustProductStock(
  actor: AdminUser,
  input: { id: string; delta: number },
): Promise<Result<{ id: string; stock: number }, AppError>> {
  return mutation('stock_adjust', async (tx) => {
    const current = await lockProduct(tx, input.id);
    if (!current) return err(appError('NOT_FOUND'));
    const stock = current.stock + input.delta;
    if (stock < 0 || stock > MAX_STOCK) return err(appError('CONFLICT'));
    await tx.update(products).set({ stock, updatedAt: new Date() }).where(eq(products.id, input.id));
    await recordAudit(tx, {
      actorUserId: actor.userId,
      action: 'product.update',
      entityId: input.id,
      before: snapshot(current),
      after: snapshot({ ...current, stock }),
    });
    return ok({ id: input.id, stock });
  });
}

export async function softDeleteProduct(actor: AdminUser, id: string): Promise<Result<{ id: string }, AppError>> {
  return mutation('delete', async (tx) => {
    const current = await lockProduct(tx, id);
    if (!current) return err(appError('NOT_FOUND'));
    const now = new Date();
    await tx.update(products).set({ deletedAt: now, status: 'draft', updatedAt: now }).where(eq(products.id, id));
    await recordAudit(tx, {
      actorUserId: actor.userId,
      action: 'product.delete',
      entityId: id,
      before: snapshot(current),
      after: null,
    });
    return ok({ id });
  });
}
