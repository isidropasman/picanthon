import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import { couponRedemptions, coupons, orders } from '@/db/schema';
import {
  evaluateCoupon,
  type CouponLine,
  type CouponRejection,
  type CouponRow,
  type CouponUsage,
} from '@/features/coupons/rules';
import { appError, type AppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { err, ok, type Result } from '@/lib/result';

type Executor = Db | Tx;

export async function findCouponByCode(ex: Executor, code: string): Promise<CouponRow | null> {
  const rows = await ex.select().from(coupons).where(eq(coupons.code, code)).limit(1);
  return rows[0] ?? null;
}

export async function couponUsageByUser(ex: Executor, userId: string, couponId: string): Promise<CouponUsage> {
  const rows = await ex
    .select({ status: orders.status })
    .from(couponRedemptions)
    .innerJoin(orders, eq(orders.id, couponRedemptions.orderId))
    .where(and(eq(couponRedemptions.couponId, couponId), eq(couponRedemptions.userId, userId)))
    .limit(1);
  const status = rows[0]?.status;
  if (status === undefined) return { usedByUser: false, heldByOwnPending: false };
  return status === 'pending'
    ? { usedByUser: false, heldByOwnPending: true }
    : { usedByUser: true, heldByOwnPending: false };
}

// Solo lee. subtotalCents está en la firma porque el checkout la pasa; el mínimo y el alcance se miden contra
// la base elegible (líneas de la categoría del cupón), que se devuelve para el tercer argumento de orderTotals.
export async function validateCouponForCart(
  tx: Tx,
  input: { userId: string; couponId: string; lines: readonly CouponLine[]; subtotalCents: number },
): Promise<Result<{ id: string; type: 'percent' | 'fixed'; value: number; eligibleSubtotalCents: number }, AppError>> {
  const reject = (reason: CouponRejection): Result<never, AppError> => {
    logger.warn('coupon.rejected', { userId: input.userId, reason });
    return err(appError('COUPON_INVALID'));
  };
  const rows = await tx.select().from(coupons).where(eq(coupons.id, input.couponId)).limit(1);
  const coupon = rows[0];
  if (!coupon) return reject('not_found');
  const usage = await couponUsageByUser(tx, input.userId, coupon.id);
  const quote = evaluateCoupon(coupon, { now: new Date(), lines: input.lines, ...usage });
  if (!quote.ok) return reject(quote.error);
  return ok({
    id: coupon.id,
    type: coupon.type,
    value: coupon.value,
    eligibleSubtotalCents: quote.value.eligibleSubtotalCents,
  });
}

// Único algoritmo de consumo: lo llama solo createOrder dentro de su transacción; el carrito nunca consume.
// Un err obliga a revertir la transacción entera (la redención ya pudo quedar insertada).
export async function consumeCoupon(
  userId: string,
  tx: Tx,
  input: { couponId: string; orderId: string },
): Promise<Result<void, CouponRejection>> {
  const inserted = await tx
    .insert(couponRedemptions)
    .values({ couponId: input.couponId, userId, orderId: input.orderId })
    .onConflictDoNothing({ target: [couponRedemptions.couponId, couponRedemptions.userId] })
    .returning({ id: couponRedemptions.id });
  if (inserted.length === 0) return err('already_used');

  const bumped = await tx
    .update(coupons)
    .set({ redeemedCount: sql`${coupons.redeemedCount} + 1` })
    .where(
      and(
        eq(coupons.id, input.couponId),
        sql`${coupons.redeemedCount} < ${coupons.maxRedemptions}`,
        eq(coupons.active, true),
        sql`${coupons.expiresAt} > now()`,
      ),
    )
    .returning({ id: coupons.id });
  if (bumped.length === 0) return err('exhausted');
  return ok(undefined);
}

export async function releaseCoupon(tx: Tx, input: { orderId: string }): Promise<void> {
  const released = await tx
    .delete(couponRedemptions)
    .where(eq(couponRedemptions.orderId, input.orderId))
    .returning({ couponId: couponRedemptions.couponId });
  const couponId = released[0]?.couponId;
  if (couponId === undefined) return;
  await tx
    .update(coupons)
    .set({ redeemedCount: sql`${coupons.redeemedCount} - 1` })
    .where(and(eq(coupons.id, couponId), sql`${coupons.redeemedCount} > 0`));
}
