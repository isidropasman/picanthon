import type { Metadata } from 'next';
import { AdminNav } from '@/features/admin/components/admin-nav';
import { requireAdmin } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Admin', robots: { index: false, follow: false } };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  return (
    <>
      <AdminNav />
      {children}
    </>
  );
}
