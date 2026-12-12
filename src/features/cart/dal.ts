import 'server-only';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db, type Db, type Tx } from '@/db/client';
import { cartCoupons, cartItems, coupons, products } from '@/db/schema';
import { toCartDto, type CartDto, type CartLine, type CartNotice, type CartTotals } from '@/features/cart/dto';
import { publicProduct } from '@/features/catalog/dal';
import { couponUsageByUser, findCouponByCode } from '@/features/coupons/dal';
import { evaluateCoupon, normalizeCouponCode, type CouponRejection } from '@/features/coupons/rules';
import { appError, type AppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import {
  lineTotalCents,
  MAX_CART_LINES,
  MAX_QTY_PER_LINE,
  orderTotals,
  STORE_CURRENCY,
} from '@/lib/money';
import { err, ok, type Result } from '@/lib/result';

type Executor = Db | Tx;

type CartRow = {
  productId: string;
  qty: number;
  name: string;
  imageUrl: string;
  category: CartLine['category'];
  priceCents: number;
  stock: number;
  visible: boolean;
};

type CartSnapshot = { totals: CartTotals; staleCoupon: boolean };

async function loadRows(ex: Executor, userId: string, lockProducts: boolean): Promise<CartRow[]> {
  const query = ex
    .select({
      productId: cartItems.productId,
      qty: cartItems.qty,
      name: products.name,
      imageUrl: products.imageUrl,
      category: products.category,
      priceCents: products.priceCents,
      stock: products.stock,
      visible: sql<boolean>`(${publicProduct()})`,
    })
    .from(cartItems)
    .innerJoin(products, eq(products.id, cartItems.productId))
    .where(eq(cartItems.userId, userId))
    // Orden estable: con lockProducts, dos checkouts concurrentes toman los locks de fila en el mismo orden.
    .orderBy(asc(cartItems.productId));
  return lockProducts ? query.for('update', { of: products }) : query;
}

function classify(rows: readonly CartRow[]): { lines: CartLine[]; notices: CartNotice[] } {
  const lines: CartLine[] = [];
  const notices: CartNotice[] = [];
  for (const row of rows) {
    if (!row.visible) {
      notices.push({ kind: 'removed', productId: row.productId, name: row.name, reason: 'unavailable' });
      continue;
    }
    if (row.stock === 0) {
      notices.push({ kind: 'removed', productId: row.productId, name: row.name, reason: 'out_of_stock' });
      continue;
    }
    const maxQty = Math.min(row.stock, MAX_QTY_PER_LINE);
    const qty = Math.min(row.qty, maxQty);
    if (qty !== row.qty) {
      notices.push({ kind: 'qty_adjusted', productId: row.productId, name: row.name, from: row.qty, to: qty });
    }
    lines.push({
      productId: row.productId,
      name: row.name,
      imageUrl: row.imageUrl,
      category: row.category,
      unitPriceCents: row.priceCents,
      qty,
      lineTotalCents: lineTotalCents(row.priceCents, qty),
      maxQty,
    });
  }
  return { lines, notices };
}

async function snapshot(ex: Executor, userId: string, lockProducts: boolean): Promise<CartSnapshot> {
  const { lines, notices } = classify(await loadRows(ex, userId, lockProducts));
  const subtotalCents = lines.reduce((acc, line) => acc + line.lineTotalCents, 0);

  const applied = await ex
    .select({ coupon: coupons })
    .from(cartCoupons)
    .innerJoin(coupons, eq(coupons.id, cartCoupons.couponId))
    .where(eq(cartCoupons.userId, userId))
    .limit(1);
  const coupon = applied[0]?.coupon;

  if (!coupon) {
    return {
      totals: { lines, notices, coupon: null, ...orderTotals(subtotalCents, null), currency: STORE_CURRENCY },
      staleCoupon: false,
    };
  }

  const usage = await couponUsageByUser(ex, userId, coupon.id);
  const quote = evaluateCoupon(coupon, { now: new Date(), lines, ...usage });
  if (!quote.ok) {
    return {
      totals: {
        lines,
        notices: [...notices, { kind: 'coupon_removed' }],
        coupon: null,
        ...orderTotals(subtotalCents, null),
        currency: STORE_CURRENCY,
      },
      staleCoupon: true,
    };
  }
  return {
    totals: {
      lines,
      notices,
      coupon: { id: coupon.id, code: coupon.code },
      ...orderTotals(subtotalCents, quote.value, quote.value.eligibleSubtotalCents),
      currency: STORE_CURRENCY,
    },
    staleCoupon: false,
  };
}

export async function computeCartTotals(
  userId: string,
  opts?: { tx?: Tx; lockProducts?: boolean },
): Promise<CartTotals> {
  const tx = opts?.tx;
  const result = await snapshot(tx ?? db, userId, tx !== undefined && opts?.lockProducts === true);
  return result.totals;
}

export async function reconcileCart(
  userId: string,
  tx: Tx,
  opts?: { lockProducts?: boolean },
): Promise<CartTotals> {
  const { totals, staleCoupon } = await snapshot(tx, userId, opts?.lockProducts === true);

  const removed = totals.notices.flatMap((notice) => (notice.kind === 'removed' ? [notice.productId] : []));
  if (removed.length > 0) {
    await tx.delete(cartItems).where(and(eq(cartItems.userId, userId), inArray(cartItems.productId, removed)));
  }
  for (const notice of totals.notices) {
    if (notice.kind !== 'qty_adjusted') continue;
    await tx
      .update(cartItems)
      .set({ qty: notice.to })
      .where(and(eq(cartItems.userId, userId), eq(cartItems.productId, notice.productId)));
  }
  if (staleCoupon) await tx.delete(cartCoupons).where(eq(cartCoupons.userId, userId));
  return totals;
}

// Misma clave que el advisory lock de createOrder: mutaciones de carrito, cupón y checkout del mismo
// usuario quedan en una sola fila. Es reentrante dentro de la transacción y se libera al terminarla.
export async function lockUserCart(userId: string, tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('checkout:' || ${userId}, 0))`);
}

export async function clearCart(userId: string, tx: Tx): Promise<void> {
  await tx.delete(cartItems).where(eq(cartItems.userId, userId));
  await tx.delete(cartCoupons).where(eq(cartCoupons.userId, userId));
}

// Segunda reconciliación: la mutación recién hecha puede dejar al cupón fuera de alcance o bajo el mínimo.
async function settle(userId: string, tx: Tx, earlier: readonly CartNotice[]): Promise<Result<CartDto, AppError>> {
  const totals = await reconcileCart(userId, tx);
  return ok(toCartDto({ ...totals, notices: [...earlier, ...totals.notices] }));
}

// Devolver err no revierte la limpieza de reconcileCart: la transacción hace commit igual.
export async function addItem(
  userId: string,
  input: { productId: string; qty: number },
): Promise<Result<CartDto, AppError>> {
  return db.transaction(async (tx): Promise<Result<CartDto, AppError>> => {
    await lockUserCart(userId, tx);
    const cart = await reconcileCart(userId, tx);

    const found = await tx
      .select({ stock: products.stock })
      .from(products)
      .where(and(eq(products.id, input.productId), publicProduct()))
      .limit(1);
    const product = found[0];
    if (!product) return err(appError('NOT_FOUND'));

    const current = cart.lines.find((line) => line.productId === input.productId)?.qty ?? 0;
    if (current === 0 && cart.lines.length >= MAX_CART_LINES) return err(appError('CONFLICT'));
    const next = current + input.qty;
    if (next > MAX_QTY_PER_LINE) return err(appError('VALIDATION'));
    if (next > product.stock) return err(appError('OUT_OF_STOCK'));

    await tx
      .insert(cartItems)
      .values({ userId, productId: input.productId, qty: next })
      .onConflictDoUpdate({ target: [cartItems.userId, cartItems.productId], set: { qty: next } });
    return settle(userId, tx, cart.notices);
  });
}

export async function setItemQty(
  userId: string,
  input: { productId: string; qty: number },
): Promise<Result<CartDto, AppError>> {
  return db.transaction(async (tx): Promise<Result<CartDto, AppError>> => {
    await lockUserCart(userId, tx);
    const cart = await reconcileCart(userId, tx);

    const line = cart.lines.find((candidate) => candidate.productId === input.productId);
    if (!line) return err(appError('NOT_FOUND'));
    if (input.qty > line.maxQty) return err(appError('OUT_OF_STOCK'));

    await tx
      .update(cartItems)
      .set({ qty: input.qty })
      .where(and(eq(cartItems.userId, userId), eq(cartItems.productId, input.productId)));
    return settle(userId, tx, cart.notices);
  });
}

export async function removeItem(
  userId: string,
  input: { productId: string },
): Promise<Result<CartDto, AppError>> {
  return db.transaction(async (tx): Promise<Result<CartDto, AppError>> => {
    await lockUserCart(userId, tx);
    await tx
      .delete(cartItems)
      .where(and(eq(cartItems.userId, userId), eq(cartItems.productId, input.productId)));
    return settle(userId, tx, []);
  });
}

// Solo valida y asocia el cupón al carrito; el consumo es exclusivo de createOrder.
export async function applyCouponToCart(userId: string, rawCode: string): Promise<Result<CartDto, AppError>> {
  // Un solo error para cualquier motivo: el motivo real va al log, nunca al cliente ni con el código tipeado.
  const reject = (reason: CouponRejection): Result<never, AppError> => {
    logger.warn('coupon.rejected', { userId, reason });
    return err(appError('COUPON_INVALID'));
  };

  const code = normalizeCouponCode(rawCode);
  if (code === null) return reject('malformed');

  return db.transaction(async (tx): Promise<Result<CartDto, AppError>> => {
    await lockUserCart(userId, tx);
    const cart = await reconcileCart(userId, tx);
    if (cart.coupon !== null) return reject('already_applied');

    const coupon = await findCouponByCode(tx, code);
    if (!coupon) return reject('not_found');

    const usage = await couponUsageByUser(tx, userId, coupon.id);
    const quote = evaluateCoupon(coupon, { now: new Date(), lines: cart.lines, ...usage });
    if (!quote.ok) return reject(quote.error);

    const inserted = await tx
      .insert(cartCoupons)
      .values({ userId, couponId: coupon.id })
      .onConflictDoNothing({ target: cartCoupons.userId })
      .returning({ userId: cartCoupons.userId });
    if (inserted.length === 0) return reject('already_applied');

    return settle(userId, tx, cart.notices);
  });
}

export async function removeCouponFromCart(userId: string): Promise<Result<CartDto, AppError>> {
  return db.transaction(async (tx): Promise<Result<CartDto, AppError>> => {
    await lockUserCart(userId, tx);
    await tx.delete(cartCoupons).where(eq(cartCoupons.userId, userId));
    return settle(userId, tx, []);
  });
}
