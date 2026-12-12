import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { coupons, type ProductCategory } from '@/db/schema';
import { normalizeCouponCode } from '@/features/coupons/rules';

type SeedCoupon = {
  code: string;
  type: 'percent' | 'fixed';
  value: number;
  minSubtotalCents: number;
  category: ProductCategory | null;
  maxRedemptions: number;
  redeemedCount: number;
  expiresAt: Date;
};

const ars = (pesos: number) => pesos * 100;
const FAR_FUTURE = new Date('2030-01-01T00:00:00Z');
const PAST = new Date('2020-01-01T00:00:00Z');

export const SEED_COUPONS: SeedCoupon[] = [
  { code: 'PICANTE10', type: 'percent', value: 10, minSubtotalCents: 0, category: null, maxRedemptions: 1000, redeemedCount: 0, expiresAt: FAR_FUTURE },
  { code: 'FARADAY20', type: 'percent', value: 20, minSubtotalCents: 0, category: 'faraday', maxRedemptions: 1000, redeemedCount: 0, expiresAt: FAR_FUTURE },
  { code: 'BIENVENIDA', type: 'fixed', value: ars(20_000), minSubtotalCents: ars(200_000), category: null, maxRedemptions: 1000, redeemedCount: 0, expiresAt: FAR_FUTURE },
  { code: 'VENCIDO', type: 'percent', value: 10, minSubtotalCents: 0, category: null, maxRedemptions: 1000, redeemedCount: 0, expiresAt: PAST },
];

// El repo es público: el cupón de un solo uso no lleva código fijo. Sin SEED_COUPON_UNICO no se crea.
function singleUseCoupon(): SeedCoupon[] {
  // El seed corre fuera de Next y esta variable es opcional y solo suya: no pasa por el schema de @/env.
  // eslint-disable-next-line no-restricted-syntax
  const raw = process.env.SEED_COUPON_UNICO;
  if (raw === undefined || raw === '') return [];
  const code = normalizeCouponCode(raw);
  if (code === null) throw new Error('SEED_COUPON_UNICO no tiene formato de código de cupón');
  return [
    { code, type: 'fixed', value: ars(50_000), minSubtotalCents: 0, category: null, maxRedemptions: 1, redeemedCount: 0, expiresAt: FAR_FUTURE },
  ];
}

// Reaplica los términos pero no pisa redeemed_count: volver a sembrar no devuelve usos ya consumidos.
export async function seedCoupons(db: Db): Promise<number> {
  const rows = await db
    .insert(coupons)
    .values([...SEED_COUPONS, ...singleUseCoupon()])
    .onConflictDoUpdate({
      target: coupons.code,
      set: {
        type: sql`excluded.type`,
        value: sql`excluded.value`,
        minSubtotalCents: sql`excluded.min_subtotal_cents`,
        category: sql`excluded.category`,
        maxRedemptions: sql`excluded.max_redemptions`,
        expiresAt: sql`excluded.expires_at`,
        active: true,
      },
    })
    .returning({ id: coupons.id });
  return rows.length;
}
