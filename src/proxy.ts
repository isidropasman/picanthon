import { NextResponse, type NextRequest } from 'next/server';
import { clerkMiddleware } from '@clerk/nextjs/server';
import { isSessionRevoked } from '@/lib/auth/session-denylist';
import { rateLimit, type LimitKey } from '@/lib/rate-limit';
import { getClientIp } from '@/lib/request';

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST']);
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

function isNavigation(req: NextRequest): boolean {
  return req.headers.get('sec-fetch-dest') === 'document' || req.headers.has('rsc');
}

export default clerkMiddleware(
  async (auth, req) => {
    if (!ALLOWED_METHODS.has(req.method)) {
      return new NextResponse(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
    }

    const { pathname } = req.nextUrl;
    const session = await auth();
    const revoked = session.sessionId ? await isSessionRevoked(session.sessionId) : false;
    const userId = session.userId && !revoked ? session.userId : null;
    const ip = getClientIp(req.headers);
    const identifier = userId ?? ip;
    const isWebhook = pathname === WEBHOOK_PATH;

    const checks: Array<[LimitKey, string]> = [['global', identifier]];
    if (isWebhook && req.method === 'POST') checks.push(['webhook.payments', ip]);
    else if (req.method === 'POST') checks.push(['mutations', identifier]);
    else if (under(pathname, '/productos')) checks.push(['catalog.search', identifier]);

    for (const [key, id] of checks) {
      const limited = await rateLimit(key, id);
      if (!limited.ok) return tooMany(limited.error.retryAfterSeconds);
    }

    if (isWebhook) return NextResponse.next();

    if (!userId) {
      if (req.method === 'POST' && req.headers.has('next-action')) {
        return new NextResponse(null, { status: 401 });
      }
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
        'img-src': ["'self'", 'data:', 'https://img.clerk.com'],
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
