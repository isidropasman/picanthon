// x-vercel-forwarded-for lo escribe el edge de Vercel y pisa lo que mande el cliente.
export function getClientIp(headers: Headers): string {
  const vercel = headers.get('x-vercel-forwarded-for') ?? headers.get('x-real-ip');
  if (vercel) return vercel.split(',')[0].trim();
  return '0.0.0.0';
}
