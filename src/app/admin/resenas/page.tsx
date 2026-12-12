import { formatDateTime } from '@/features/admin/format';
import { parseAdminListQuery } from '@/features/admin/schemas';
import { listReviewsForAdmin } from '@/features/reviews/dal';
import { requireAdmin } from '@/lib/auth/session';

export default async function AdminReviewsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requireAdmin();
  const { page } = parseAdminListQuery(await searchParams);
  const reviews = await listReviewsForAdmin(admin, page);

  return (
    <div className="page max-w-3xl">
      <h1 className="page-title">Reseñas</h1>
      <p className="mt-1 text-sm text-muted">Solo lectura. Se muestran tal cual las escribió cada cliente.</p>

      {reviews.length === 0 ? (
        <p className="card mt-8 p-8 text-center text-muted">No hay reseñas para mostrar.</p>
      ) : (
        <ul className="mt-8 flex flex-col gap-4">
          {reviews.map((review) => (
            <li key={review.id} className="card p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium">{review.productName}</p>
                <p className="font-mono text-xs text-muted">{formatDateTime(review.createdAt)}</p>
              </div>
              <p className="mt-1 break-all font-mono text-xs text-muted">
                {review.authorName} · {review.userId}
              </p>
              <p className="mt-3 whitespace-pre-line break-words text-sm text-paper">{review.body}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
