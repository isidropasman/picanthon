import Link from 'next/link';
import { CreateProductForm } from '@/features/admin/components/product-forms';
import { requireAdmin } from '@/lib/auth/session';

export default async function NewProductPage() {
  await requireAdmin();
  return (
    <div className="page max-w-3xl">
      <Link href="/admin/productos" className="font-mono text-xs text-muted hover:text-paper">
        ← Agentes
      </Link>
      <h1 className="page-title mt-3">Nuevo agente</h1>
      <div className="mt-8">
        <CreateProductForm />
      </div>
    </div>
  );
}
