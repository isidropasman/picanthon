import type { NextConfig } from 'next';
import { withBotId } from 'botid/next/config';

const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
  },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
];

// Un comodín en esta variable abriría el optimizador a hosts ajenos: solo se acepta un hostname literal.
const blobHostname = process.env.BLOB_PUBLIC_HOSTNAME;
const blobPatterns =
  blobHostname && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(blobHostname)
    ? [{ protocol: 'https' as const, hostname: blobHostname, port: '', pathname: '/products/**', search: '' }]
    : [];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  // El optimizador solo sirve archivos propios y las portadas de nuestro store de Blob: con un único
  // host exacto, sin query y sin seguir redirecciones, no se puede usar como proxy.
  images: { dangerouslyAllowSVG: false, remotePatterns: blobPatterns, maximumRedirects: 0 },
  experimental: { serverActions: { bodySizeLimit: '4.5mb' } },
  turbopack: {
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'], as: '*.css' },
    },
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default withBotId(nextConfig);
