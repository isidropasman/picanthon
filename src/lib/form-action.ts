import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { getAdminUser, getSessionUser, type AdminUser, type SessionUser } from '@/lib/auth/session';
import { PUBLIC_MESSAGES, type AppErrorCode } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { rateLimit, type LimitKey } from '@/lib/rate-limit';

// `back` siempre es una ruta interna armada por el servidor, nunca un valor del request.
export function failTo(back: string, code: AppErrorCode): never {
  redirect(`${back}${back.includes('?') ? '&' : '?'}error=${code}`);
}

export async function guardUser(limit: LimitKey, back: string): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect('/ingresar');
  const limited = await rateLimit(limit, user.userId);
  if (!limited.ok) failTo(back, 'RATE_LIMITED');
  return user;
}

export async function guardAdmin(limit: LimitKey, back: string): Promise<AdminUser> {
  const admin = await getAdminUser();
  if (!admin) {
    logger.warn('authz.denied', { scope: 'admin.action' });
    notFound();
  }
  const limited = await rateLimit(limit, admin.userId);
  if (!limited.ok) failTo(back, 'RATE_LIMITED');
  return admin;
}

// Un campo repetido (qty=1&qty=-5) se trata como ausente.
export function field(formData: FormData, name: string): string | undefined {
  const all = formData.getAll(name);
  const only = all.length === 1 ? all[0] : undefined;
  return typeof only === 'string' ? only : undefined;
}

// El código viaja por la URL; el texto que se muestra sale siempre de la tabla fija.
export function errorMessage(value: string | string[] | undefined): string | null {
  if (typeof value !== 'string' || !Object.hasOwn(PUBLIC_MESSAGES, value)) return null;
  return PUBLIC_MESSAGES[value as AppErrorCode];
}
