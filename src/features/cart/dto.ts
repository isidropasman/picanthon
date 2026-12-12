import type { ProductCategory } from '@/db/schema';
import type { STORE_CURRENCY } from '@/lib/money';

export type CartLine = {
  productId: string;
  name: string;
  imageUrl: string;
  category: ProductCategory;
  unitPriceCents: number;
  qty: number;
  lineTotalCents: number;
  maxQty: number;
};

export type CartNotice =
  | { kind: 'removed'; productId: string; name: string; reason: 'unavailable' | 'out_of_stock' }
  | { kind: 'qty_adjusted'; productId: string; name: string; from: number; to: number }
  | { kind: 'coupon_removed' };

export type CartTotals = {
  lines: CartLine[];
  notices: CartNotice[];
  coupon: { id: string; code: string } | null;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  currency: typeof STORE_CURRENCY;
};

export type CartLineDto = Omit<CartLine, 'category'>;

export type CartDto = {
  lines: CartLineDto[];
  notices: CartNotice[];
  couponCode: string | null;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  currency: string;
};

export function toCartDto(totals: CartTotals): CartDto {
  return {
    lines: totals.lines.map((line) => ({
      productId: line.productId,
      name: line.name,
      imageUrl: line.imageUrl,
      unitPriceCents: line.unitPriceCents,
      qty: line.qty,
      lineTotalCents: line.lineTotalCents,
      maxQty: line.maxQty,
    })),
    notices: totals.notices,
    couponCode: totals.coupon?.code ?? null,
    subtotalCents: totals.subtotalCents,
    discountCents: totals.discountCents,
    totalCents: totals.totalCents,
    currency: totals.currency,
  };
}
