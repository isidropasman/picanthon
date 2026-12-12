import Link from 'next/link';

export default function HomePage() {
  return (
    <div className="page">
      <p className="eyebrow">Picanthon 2026</p>
      <h1 className="page-title mt-2">Agentes de IA listos para trabajar</h1>
      <Link href="/productos" className="btn mt-6">
        Ver agentes
      </Link>
    </div>
  );
}
