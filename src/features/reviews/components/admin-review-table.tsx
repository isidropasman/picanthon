import type { AdminReviewDto } from '@/features/reviews/dto';
import { formatReviewDate } from '@/features/reviews/format-date';

export function AdminReviewTable({ reviews }: { reviews: AdminReviewDto[] }) {
  if (reviews.length === 0) {
    return <p className="text-sm text-muted">No hay reseñas.</p>;
  }

  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[44rem] text-left text-sm">
        <thead className="border-b border-line font-mono text-xs uppercase tracking-wider text-muted">
          <tr>
            <th scope="col" className="px-4 py-3 font-normal">
              Fecha
            </th>
            <th scope="col" className="px-4 py-3 font-normal">
              Producto
            </th>
            <th scope="col" className="px-4 py-3 font-normal">
              Autor
            </th>
            <th scope="col" className="px-4 py-3 font-normal">
              Reseña
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {reviews.map((review) => (
            <tr key={review.id} className="align-top">
              <td className="whitespace-nowrap px-4 py-3 text-muted">
                <time dateTime={review.createdAt.toISOString()}>{formatReviewDate(review.createdAt)}</time>
              </td>
              <td className="px-4 py-3 [overflow-wrap:anywhere]">{review.productName}</td>
              <td className="px-4 py-3">
                <p>{review.authorName}</p>
                <p className="font-mono text-xs text-muted [overflow-wrap:anywhere]">{review.userId}</p>
              </td>
              <td className="max-w-md whitespace-pre-line px-4 py-3 [overflow-wrap:anywhere]">{review.body}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
