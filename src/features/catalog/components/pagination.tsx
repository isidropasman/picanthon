import Link from 'next/link';

export function Pagination({
  page,
  totalPages,
  hrefFor,
}: {
  page: number;
  totalPages: number;
  hrefFor: (page: number) => string;
}) {
  if (totalPages <= 1) return null;
  return (
    <nav aria-label="Paginación" className="mt-8 flex items-center justify-between gap-4">
      {page > 1 ? (
        <Link href={hrefFor(page - 1)} prefetch={false} className="btn-ghost" rel="prev">
          Anterior
        </Link>
      ) : (
        <span />
      )}
      <p className="font-mono text-xs text-muted">
        Página {page} de {totalPages}
      </p>
      {page < totalPages ? (
        <Link href={hrefFor(page + 1)} prefetch={false} className="btn-ghost" rel="next">
          Siguiente
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
