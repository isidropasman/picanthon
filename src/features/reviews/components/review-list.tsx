import type { ReviewDto } from '@/features/reviews/dto';
import { formatReviewDate } from '@/features/reviews/format-date';

export function ReviewList({ reviews }: { reviews: ReviewDto[] }) {
  if (reviews.length === 0) {
    return <p className="text-sm text-muted">Todavía no hay reseñas de este agente.</p>;
  }

  return (
    <ul className="space-y-4">
      {reviews.map((review) => (
        <li key={review.id} className="card p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-mono text-xs uppercase tracking-wider text-paper">{review.authorName}</p>
            <time dateTime={review.createdAt.toISOString()} className="text-xs text-muted">
              {formatReviewDate(review.createdAt)}
            </time>
          </div>
          <p className="mt-3 whitespace-pre-line text-sm leading-6 text-paper [overflow-wrap:anywhere]">
            {review.body}
          </p>
        </li>
      ))}
    </ul>
  );
}
