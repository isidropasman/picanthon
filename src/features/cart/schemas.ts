import { z } from 'zod';
import { MAX_QTY_PER_LINE } from '@/lib/money';

const productId = z.uuid();
const qty = z.number().int().min(1).max(MAX_QTY_PER_LINE);

export const addCartItemSchema = z.strictObject({ productId, qty });
export const setCartItemQtySchema = z.strictObject({ productId, qty });
export const removeCartItemSchema = z.strictObject({ productId });
