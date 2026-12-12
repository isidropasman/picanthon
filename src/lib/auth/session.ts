import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { auth, clerkClient } from '@clerk/nextjs/server';
import { env } from '@/env';
import { isSessionRevoked } from '@/lib/auth/session-denylist';
import { logger } from '@/lib/logger';
import { isAdminHost } from '@/lib/request';

export type SessionUser = { userId: string; sessionId: string; role: 'customer' | 'admin' };
export type AdminUser = SessionUser & { role: 'admin' };

// El rol se lee del Backend API y no del token: no depende de configurar el claim en el dashboard
// y quitarle el rol a alguien corta el acceso en el acto. Nunca se lee unsafeMetadata.
const lookupRole = cache(async (userId: string): Promise<{ admin: boolean; mfa: boolean }> => {
  try {
    const client = await clerkClient();
    const user = await client.users.getUser(userId);
    return { admin: user.publicMetadata.role === 'admin', mfa: user.twoFactorEnabled };
  } catch (cause) {
    logger.error('authz.role_lookup_failed', { userId, cause });
    return { admin: false, mfa: false };
  }
});

export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const { userId, sessionId } = await auth();
  if (!userId || !sessionId) return null;
  if (await isSessionRevoked(sessionId)) return null;
  const { admin } = await lookupRole(userId);
  return { userId, sessionId, role: admin ? 'admin' : 'customer' };
});

export async function getAdminUser(): Promise<AdminUser | null> {
  if (!isAdminHost(await headers(), env.ADMIN_HOST)) return null;
  const user = await getSessionUser();
  if (!user || user.role !== 'admin') return null;
  if (env.ADMIN_REQUIRE_MFA === 'true' && !(await lookupRole(user.userId)).mfa) return null;
  return { ...user, role: 'admin' };
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect('/ingresar');
  return user;
}

export async function requireAdmin(): Promise<AdminUser> {
  const admin = await getAdminUser();
  if (!admin) {
    logger.warn('authz.denied', { scope: 'admin' });
    notFound();
  }
  return admin;
}
