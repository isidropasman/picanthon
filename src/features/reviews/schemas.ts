import { z } from 'zod';
import { multiLine } from '@/lib/text';

export const REVIEW_BODY_MIN = 3;
export const REVIEW_BODY_MAX = 2000;

export const createReviewSchema = z.strictObject({
  productId: z.uuid(),
  body: multiLine({ min: REVIEW_BODY_MIN, max: REVIEW_BODY_MAX }),
});

export type CreateReviewInput = z.infer<typeof createReviewSchema>;
