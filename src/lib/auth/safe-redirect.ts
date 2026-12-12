const ALLOWED_PREFIXES = ['/productos', '/carrito', '/checkout', '/pedidos', '/perfil', '/admin'];

export function safeInternalPath(input: string | null | undefined): string {
  if (!input || !/^\/[\w\-./?=&%]*$/.test(input) || input.includes('//')) return '/';
  const path = input.split('?')[0];
  return ALLOWED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`)) ? input : '/';
}
