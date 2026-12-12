'use server';

import { revalidatePath } from 'next/cache';
import { applyCouponToCart, removeCouponFromCart } from '@/features/cart/dal';
import { applyCouponSchema, removeCouponSchema } from '@/features/coupons/schemas';
import { authedAction } from '@/lib/safe-action';

export const applyCoupon = authedAction
  .metadata({ name: 'coupon.apply', limit: 'coupon.apply', botCheck: true })
  .inputSchema(applyCouponSchema)
  .action(async ({ parsedInput, ctx }) => {
    const result = await applyCouponToCart(ctx.user.userId, parsedInput.code);
    revalidatePath('/carrito');
    return result;
  });

export const removeCoupon = authedAction
  .metadata({ name: 'coupon.remove', limit: 'cart.mutate' })
  .inputSchema(removeCouponSchema)
  .action(async ({ ctx }) => {
    const result = await removeCouponFromCart(ctx.user.userId);
    revalidatePath('/carrito');
    return result;
  });
