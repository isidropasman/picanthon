import Link from 'next/link';
import { ReviewForm } from '@/features/reviews/components/review-form';
import { ReviewList } from '@/features/reviews/components/review-list';
import { getReviewByUser, listReviewsForProduct } from '@/features/reviews/dal';
import { getSessionUser } from '@/lib/auth/session';

// El llamador ya resolvió que el producto es público: este bloque no vuelve a chequearlo
// para leer, y la escritura lo revalida en la misma sentencia del insert.
export async function ReviewsSection({ productId }: { productId: string }) {
  const [reviews, user] = await Promise.all([listReviewsForProduct(productId), getSessionUser()]);
  const ownReview = user ? await getReviewByUser(user.userId, productId) : null;

  return (
    <section aria-labelledby="reviews-title" className="space-y-6">
      <header className="space-y-1">
        <p className="eyebrow">Opiniones</p>
        <h2 id="reviews-title" className="text-xl font-semibold tracking-tight">
          Reseñas
        </h2>
      </header>

      <ReviewList reviews={reviews} />

      <div className="card p-5">
        {!user ? (
          <p className="text-sm text-muted">
            <Link href="/ingresar" className="text-chili underline">
              Ingresá
            </Link>{' '}
            para dejar tu reseña.
          </p>
        ) : ownReview ? (
          <p className="text-sm text-muted">Ya opinaste sobre este producto.</p>
        ) : (
          <ReviewForm productId={productId} />
        )}
      </div>
    </section>
  );
}
