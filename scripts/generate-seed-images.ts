import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { SEED_PRODUCTS } from '../src/db/seeds/products';

const WIDTH = 800;
const HEIGHT = 600;

const PALETTES: Record<string, [string, string, string]> = {
  faraday: ['#7f1d1d', '#ea580c', '#fed7aa'],
  'safe-u': ['#0c4a6e', '#0ea5e9', '#bae6fd'],
  'talo-pay': ['#14532d', '#22c55e', '#bbf7d0'],
  fardo: ['#4c1d95', '#8b5cf6', '#ddd6fe'],
  picante: ['#831843', '#ec4899', '#fbcfe8'],
  build101: ['#713f12', '#eab308', '#fef08a'],
};
const FALLBACK: [string, string, string] = ['#18181b', '#71717a', '#e4e4e7'];

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

function shape(index: number, light: string): string {
  const variant = index % 4;
  if (variant === 0) {
    return `<circle cx="610" cy="170" r="150" fill="${light}" fill-opacity="0.18"/><circle cx="610" cy="170" r="90" fill="${light}" fill-opacity="0.22"/>`;
  }
  if (variant === 1) {
    return `<polygon points="520,60 760,200 620,400" fill="${light}" fill-opacity="0.2"/><polygon points="460,180 700,120 640,330" fill="${light}" fill-opacity="0.14"/>`;
  }
  if (variant === 2) {
    return `<rect x="500" y="70" width="230" height="230" rx="28" fill="${light}" fill-opacity="0.16" transform="rotate(14 615 185)"/><rect x="560" y="130" width="130" height="130" rx="18" fill="${light}" fill-opacity="0.24" transform="rotate(14 625 195)"/>`;
  }
  return `<path d="M470 330 Q560 60 760 150 Q700 330 470 330Z" fill="${light}" fill-opacity="0.2"/><circle cx="700" cy="120" r="46" fill="${light}" fill-opacity="0.25"/>`;
}

function cover(category: string, name: string, index: number): string {
  const [dark, mid, light] = PALETTES[category] ?? FALLBACK;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${dark}"/>
      <stop offset="1" stop-color="${mid}"/>
    </linearGradient>
  </defs>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="#09090b"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#g)" fill-opacity="0.92"/>
  ${shape(index, light)}
  <g stroke="${light}" stroke-opacity="0.12" stroke-width="1">
    <line x1="0" y1="450" x2="${WIDTH}" y2="450"/>
    <line x1="0" y1="500" x2="${WIDTH}" y2="500"/>
    <line x1="0" y1="550" x2="${WIDTH}" y2="550"/>
  </g>
  <text x="64" y="400" font-family="Helvetica, Arial, sans-serif" font-size="220" font-weight="700" fill="${light}" fill-opacity="0.95">${initials(name)}</text>
</svg>`;
}

async function main(): Promise<void> {
  const outDir = path.join(process.cwd(), 'public', 'seed');
  await mkdir(outDir, { recursive: true });
  for (const [index, product] of SEED_PRODUCTS.entries()) {
    const svg = cover(product.category, product.name, index);
    await sharp(Buffer.from(svg)).webp({ quality: 82 }).toFile(path.join(outDir, `${product.slug}.webp`));
  }
  process.stdout.write(`${SEED_PRODUCTS.length} portadas generadas en public/seed\n`);
}

main().catch((cause: unknown) => {
  process.stderr.write(`${cause instanceof Error ? cause.message : 'error'}\n`);
  process.exit(1);
});
