export function safeInternalPath(input: string | null | undefined): string {
  if (!input) return '/';
  if (!input.startsWith('/') || input.startsWith('//') || input.includes('\\') || input.includes('//')) return '/';
  return input;
}
