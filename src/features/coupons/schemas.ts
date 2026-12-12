import { z } from 'zod';

export const COUPON_CODE_RAW_MAX = 64;

export const applyCouponSchema = z.strictObject({ code: z.string().min(1).max(COUPON_CODE_RAW_MAX) });
export const removeCouponSchema = z.strictObject({});
