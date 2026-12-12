import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import { headers } from 'next/headers';
import { ClerkProvider } from '@clerk/nextjs';
import { SiteHeader } from '@/components/site-header';
import { env } from '@/env';
import { clerkLocalization } from '@/lib/auth/clerk-localization';
import './globals.css';

const geistSans = Geist({ variable: '--font-geist-sans', subsets: ['latin'] });
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'] });

export const metadata: Metadata = {
  title: { default: 'Agentería', template: '%s · Agentería' },
  description:
    'Tienda de agentes de IA inspirados en las empresas de la Picanthon. Demo de hackathon: no son productos oficiales.',
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;

  return (
    <ClerkProvider
      nonce={nonce}
      localization={clerkLocalization}
      signInUrl="/ingresar"
      signUpUrl="/registro"
      signInFallbackRedirectUrl="/"
      signUpFallbackRedirectUrl="/"
      allowedRedirectOrigins={env.ADMIN_HOST ? [env.APP_URL, `https://${env.ADMIN_HOST}`] : [env.APP_URL]}
      telemetry={false}
    >
      <html lang="es" className={`${geistSans.variable} ${geistMono.variable}`}>
        <body className="flex min-h-screen flex-col antialiased">
          <SiteHeader />
          <main className="flex-1">{children}</main>
          <footer className="border-t border-line">
            <p className="mx-auto w-full max-w-6xl px-4 py-6 text-xs text-muted sm:px-6">
              Demo de hackathon. Los agentes están inspirados en lo que hace cada empresa; no son productos
              oficiales ni están avalados por ellas.
            </p>
          </footer>
        </body>
      </html>
    </ClerkProvider>
  );
}
