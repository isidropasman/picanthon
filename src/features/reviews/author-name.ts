import { createHash } from 'node:crypto';

// Seudónimo derivado del id de sesión: no hay campo de autor que el usuario pueda elegir
// ni nombre real publicado en una página pública.
export function reviewAuthorName(userId: string): string {
  const digest = createHash('sha256').update(userId).digest('hex');
  return `Cliente ${digest.slice(0, 4).toUpperCase()}`;
}
