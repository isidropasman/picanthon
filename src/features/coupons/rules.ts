import type { coupons, ProductCategory } from '@/db/schema';
import { err, ok, type Result } from '@/lib/result';

export type CouponRow = typeof coupons.$inferSelect;

export type CouponRejection =
  | 'malformed'
  | 'already_applied'
  | 'not_found'
  | 'inactive'
  | 'expired'
  | 'exhausted'
  | 'already_used'
  | 'out_of_scope'
  | 'below_minimum';

export type CouponQuote = {
  couponId: string;
  code: string;
  type: 'percent' | 'fixed';
  value: number;
  eligibleSubtotalCents: number;
};

export type CouponLine = { category: ProductCategory; lineTotalCents: number };

export type CouponUsage = { usedByUser: boolean; heldByOwnPending: boolean };

const COUPON_CODE_RE = /^[A-Za-z0-9-]{4,40}$/;

// El regex va antes de toUpperCase: letras no ASCII que al pasar a mayúscula caen en ASCII (ı → I) quedan afuera.
export function normalizeCouponCode(raw: string): string | null {
  const candidate = raw.normalize('NFKC').trim();
  return COUPON_CODE_RE.test(candidate) ? candidate.toUpperCase() : null;
}

export function evaluateCoupon(
  coupon: CouponRow,
  ctx: { now: Date; lines: readonly CouponLine[] } & CouponUsage,
): Result<CouponQuote, CouponRejection> {
  if (!coupon.active) return err('inactive');
  if (coupon.expiresAt <= ctx.now) return err('expired');
  if (ctx.usedByUser) return err('already_used');
  // La redención de la orden pendiente propia no cuenta: createOrder la libera antes de volver a consumir.
  const used = coupon.redeemedCount - (ctx.heldByOwnPending ? 1 : 0);
  if (used >= coupon.maxRedemptions) return err('exhausted');
  const eligible = ctx.lines
    .filter((line) => coupon.category === null || line.category === coupon.category)
    .reduce((acc, line) => acc + line.lineTotalCents, 0);
  if (eligible === 0) return err('out_of_scope');
  if (eligible < coupon.minSubtotalCents) return err('below_minimum');
  return ok({
    couponId: coupon.id,
    code: coupon.code,
    type: coupon.type,
    value: coupon.value,
    eligibleSubtotalCents: eligible,
  });
}
