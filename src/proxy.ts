import { NextResponse, type NextRequest } from 'next/server';
import { clerkMiddleware } from '@clerk/nextjs/server';
import { env } from '@/env';
import { isSessionRevoked } from '@/lib/auth/session-denylist';
import { rateLimit, type LimitKey } from '@/lib/rate-limit';
import { getClientIp, isAdminHost, requestHost } from '@/lib/request';

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST']);
// Vercel corta en 4.5 MB; lo repetimos acá para responder 413 también en local y en otros hosts.
const MAX_BODY_BYTES = 4.5 * 1024 * 1024;
const WEBHOOK_PATH = '/api/webhooks/pagos';

const PROTECTED_PREFIXES = ['/carrito', '/checkout', '/pedidos', '/perfil', '/admin'];

const under = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
const isProtected = (pathname: string) => PROTECTED_PREFIXES.some((prefix) => under(pathname, prefix));

function tooMany(retryAfterSeconds: number): NextResponse {
  return new NextResponse('Demasiadas solicitudes', {
    status: 429,
    headers: { 'Retry-After': String(retryAfterSeconds) },
  });
}

function sameOrigin(origin: string, req: NextRequest): boolean {
  try {
    return new URL(origin).host.toLowerCase() === requestHost(req.headers);
  } catch {
    return false;
  }
}

function isNavigation(req: NextRequest): boolean {
  return req.headers.get('sec-fetch-dest') === 'document' || req.headers.has('rsc');
}

export default clerkMiddleware(
  async (auth, req) => {
    if (!ALLOWED_METHODS.has(req.method)) {
      return new NextResponse(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
    }

    const { pathname } = req.nextUrl;
    const isWebhook = pathname === WEBHOOK_PATH;

    if (req.method === 'POST') {
      if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
        return new NextResponse(null, { status: 413 });
      }
      const origin = req.headers.get('origin');
      if (!isWebhook && origin && !sameOrigin(origin, req)) {
        return new NextResponse(null, { status: 403 });
      }
    }

    const session = await auth();
    const revoked = session.sessionId ? await isSessionRevoked(session.sessionId) : false;
    const userId = session.userId && !revoked ? session.userId : null;
    const ip = getClientIp(req.headers);
    const identifier = userId ?? ip;

    const checks: Array<[LimitKey, string]> = [[userId ? 'global' : 'global.anon', identifier]];
    if (isWebhook && req.method === 'POST') checks.push(['webhook.payments', ip]);
    else if (req.method === 'POST') checks.push(['mutations', identifier]);
    else if (under(pathname, '/productos')) checks.push([userId ? 'catalog.search' : 'catalog.search.anon', identifier]);

    for (const [key, id] of checks) {
      const limited = await rateLimit(key, id);
      if (!limited.ok) return tooMany(limited.error.retryAfterSeconds);
    }

    if (isWebhook) return NextResponse.next();

    // El panel se sirve solo en su propio host, y ese host no sirve la tienda.
    const onAdminPath = under(pathname, '/admin');
    if (env.ADMIN_HOST) {
      const onAdminHost = isAdminHost(req.headers, env.ADMIN_HOST);
      if (onAdminPath && !onAdminHost) return new NextResponse(null, { status: 404 });
      if (onAdminHost && !onAdminPath && !under(pathname, '/ingresar')) {
        return NextResponse.redirect(new URL('/admin', req.url));
      }
    }

    if (!userId) {
      if (req.method === 'POST') return new NextResponse(null, { status: 401 });
      if (isProtected(pathname)) {
        if (isNavigation(req)) return NextResponse.redirect(new URL('/ingresar', req.url));
        return new NextResponse(null, { status: 401 });
      }
    }

    return NextResponse.next();
  },
  {
    contentSecurityPolicy: {
      strict: true,
      directives: {
        'img-src': ["'self'", 'data:', 'https://img.clerk.com', `https://${env.BLOB_PUBLIC_HOSTNAME}`],
        'form-action': ["'self'", 'https://checkout.stripe.com'],
        'frame-ancestors': ["'none'"],
        'base-uri': ["'self'"],
        'object-src': ["'none'"],
      },
    },
  },
);

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|woff2?)$).*)'],
};
