export const STORE_CURRENCY = 'ARS' as const;
export const MIN_CHARGE_CENTS = 100_000;

// Stripe acepta hasta ocho dígitos en la unidad mínima de la moneda.
export const MAX_ORDER_TOTAL_CENTS = 99_999_999;

export const MAX_QTY_PER_LINE = 10;
export const MAX_CART_LINES = 20;
// La sesión de la pasarela vence antes que la orden: Stripe rechaza expires_at a menos de 30 minutos.
export const ORDER_TTL_MINUTES = 40;
export const PROVIDER_SESSION_TTL_MINUTES = 31;

type CouponTerms = { type: 'percent' | 'fixed'; value: number };

export function assertCents(n: number): void {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error('Monto en centavos inválido');
  }
}

export function lineTotalCents(unitPriceCents: number, qty: number): number {
  assertCents(unitPriceCents);
  assertCents(qty);
  const total = unitPriceCents * qty;
  assertCents(total);
  return total;
}

// Solo recorta a la base. El recorte contra el mínimo cobrable lo hace orderTotals.
export function discountCents(baseCents: number, coupon: CouponTerms): number {
  assertCents(baseCents);
  assertCents(coupon.value);
  if (coupon.type === 'percent') {
    const percent = Math.min(coupon.value, 100);
    return Math.floor((baseCents * percent) / 100);
  }
  return Math.min(coupon.value, baseCents);
}

export function orderTotals(
  subtotalCents: number,
  coupon: CouponTerms | null,
  eligibleSubtotalCents: number = subtotalCents,
): { subtotalCents: number; discountCents: number; totalCents: number } {
  assertCents(subtotalCents);
  assertCents(eligibleSubtotalCents);
  if (coupon === null) {
    return { subtotalCents, discountCents: 0, totalCents: subtotalCents };
  }
  const base = Math.min(eligibleSubtotalCents, subtotalCents);
  const maxDiscount = Math.max(0, subtotalCents - MIN_CHARGE_CENTS);
  const discount = Math.min(discountCents(base, coupon), maxDiscount);
  return { subtotalCents, discountCents: discount, totalCents: subtotalCents - discount };
}

const formatter = new Intl.NumberFormat('es-AR', { style: 'currency', currency: STORE_CURRENCY });

export function formatCents(cents: number): string {
  return formatter.format(cents / 100);
}
