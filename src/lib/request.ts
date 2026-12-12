// x-vercel-forwarded-for lo escribe el edge de Vercel y pisa lo que mande el cliente.
export function getClientIp(headers: Headers): string {
  const vercel = headers.get('x-vercel-forwarded-for') ?? headers.get('x-real-ip');
  if (vercel) return vercel.split(',')[0].trim();
  return '0.0.0.0';
}

export function requestHost(headers: Headers): string {
  return (headers.get('x-forwarded-host') ?? headers.get('host') ?? '').toLowerCase();
}

// Sin adminHost configurado (local) el panel vive en el mismo host que la tienda.
export function isAdminHost(headers: Headers, adminHost: string | undefined): boolean {
  return !adminHost || requestHost(headers) === adminHost.toLowerCase();
}
