import 'server-only';
import { and, desc, eq } from 'drizzle-orm';
import { db, type Tx } from '@/db/client';
import { auditLog } from '@/db/schema';
import type { AuditEntryDto, ProductAuditAction, ProductAuditSnapshot } from '@/features/admin/dto';
import type { AdminUser } from '@/lib/auth/session';

const AUDIT_LIMIT = 50;

// audit_log es solo-agregar: este módulo no expone ni update ni delete.
export async function recordAudit(
  tx: Tx,
  entry: {
    actorUserId: string;
    action: ProductAuditAction;
    entityId: string;
    before: ProductAuditSnapshot | null;
    after: ProductAuditSnapshot | null;
  },
): Promise<void> {
  await tx.insert(auditLog).values({
    actorUserId: entry.actorUserId,
    action: entry.action,
    entity: 'product',
    entityId: entry.entityId,
    before: entry.before,
    after: entry.after,
  });
}

function isSnapshot(value: unknown): value is ProductAuditSnapshot {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.name === 'string' &&
    typeof v.priceCents === 'number' &&
    typeof v.stock === 'number' &&
    typeof v.category === 'string' &&
    typeof v.status === 'string' &&
    typeof v.imageUrl === 'string'
  );
}

export async function listAuditForProduct(_actor: AdminUser, productId: string): Promise<AuditEntryDto[]> {
  const rows = await db
    .select({
      id: auditLog.id,
      actorUserId: auditLog.actorUserId,
      action: auditLog.action,
      before: auditLog.before,
      after: auditLog.after,
      createdAt: auditLog.createdAt,
    })
    .from(auditLog)
    .where(and(eq(auditLog.entity, 'product'), eq(auditLog.entityId, productId)))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(AUDIT_LIMIT);
  return rows.map((r) => ({
    id: r.id,
    actorUserId: r.actorUserId,
    action: r.action,
    before: isSnapshot(r.before) ? r.before : null,
    after: isSnapshot(r.after) ? r.after : null,
    createdAt: r.createdAt,
  }));
}
