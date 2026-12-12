import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="page">
      <p className="eyebrow">404</p>
      <h1 className="page-title mt-2">No encontramos lo que buscabas</h1>
      <Link href="/" className="btn mt-6">
        Volver al catálogo
      </Link>
    </div>
  );
}
