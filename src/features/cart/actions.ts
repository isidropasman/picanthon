'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { addItem, removeItem, setItemQty } from '@/features/cart/dal';
import { addCartItemSchema, removeCartItemSchema, setCartItemQtySchema } from '@/features/cart/schemas';
import { sweepExpiredOrdersThrottled } from '@/features/checkout/create-order';
import { authedAction } from '@/lib/safe-action';

// Se revalida también ante err: la reconciliación previa pudo cambiar el carrito aunque la mutación falle.
export const addCartItem = authedAction
  .metadata({ name: 'cart.addItem', limit: 'cart.mutate' })
  .inputSchema(addCartItemSchema)
  .action(async ({ parsedInput, ctx }) => {
    const result = await addItem(ctx.user.userId, parsedInput);
    revalidatePath('/carrito');
    // Devuelve al catálogo el stock retenido por órdenes abandonadas sin depender de un cron.
    after(() => sweepExpiredOrdersThrottled());
    return result;
  });

export const setCartItemQty = authedAction
  .metadata({ name: 'cart.setQty', limit: 'cart.mutate' })
  .inputSchema(setCartItemQtySchema)
  .action(async ({ parsedInput, ctx }) => {
    const result = await setItemQty(ctx.user.userId, parsedInput);
    revalidatePath('/carrito');
    return result;
  });

export const removeCartItem = authedAction
  .metadata({ name: 'cart.removeItem', limit: 'cart.mutate' })
  .inputSchema(removeCartItemSchema)
  .action(async ({ parsedInput, ctx }) => {
    const result = await removeItem(ctx.user.userId, parsedInput);
    revalidatePath('/carrito');
    return result;
  });
