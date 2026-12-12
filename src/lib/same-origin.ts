import { requestHost } from '@/lib/request';

function hostOf(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

// Sin Origin no se asume mismo origen: solo vale un Referer del propio sitio. Los navegadores mandan
// Origin en todo POST, así que quien llega sin ninguno de los dos no es un formulario de la tienda.
export function isSameOriginPost(headers: Headers): boolean {
  const source = headers.get('origin') ?? headers.get('referer');
  if (!source) return false;
  return hostOf(source) === requestHost(headers);
}
