'use server';

import { revalidatePath } from 'next/cache';

import { authedAction } from '@/lib/safe-action';

import { reviewAuthorName } from './author-name';
import { createReview } from './dal';
import { createReviewSchema } from './schemas';

export const createReviewAction = authedAction
  .metadata({ name: 'review.create', limit: 'review.create', botCheck: true })
  .inputSchema(createReviewSchema)
  .action(async ({ parsedInput, ctx }) => {
    const result = await createReview(ctx.user.userId, {
      productId: parsedInput.productId,
      body: parsedInput.body,
      authorName: reviewAuthorName(ctx.user.userId),
    });
    if (result.ok) revalidatePath(`/productos/${parsedInput.productId}`);
    return result;
  });
