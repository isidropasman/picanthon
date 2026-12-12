export type ReviewDto = { id: string; authorName: string; body: string; createdAt: Date };

export type AdminReviewDto = ReviewDto & { productId: string; productName: string; userId: string };
