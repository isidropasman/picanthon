'use server';

import { startCheckout } from '@/features/checkout/create-order';
import { startCheckoutSchema } from '@/features/checkout/schemas';
import { authedAction } from '@/lib/safe-action';

export const startCheckoutAction = authedAction
  .metadata({ name: 'checkout.create', limit: 'checkout.create', botCheck: true })
  .inputSchema(startCheckoutSchema)
  .action(async ({ ctx }) => startCheckout(ctx.user.userId));
