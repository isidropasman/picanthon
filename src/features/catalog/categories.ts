import type { ProductCategory } from '@/db/schema';

type CategoryInfo = { label: string; focus: string; accent: string };

// Clases completas y no interpoladas: Tailwind solo genera las que encuentra escritas.
export const CATEGORY_INFO: Record<ProductCategory, CategoryInfo> = {
  faraday: {
    label: 'Faraday',
    focus: 'Gestión de vulnerabilidades y seguridad ofensiva',
    accent: 'bg-orange-500',
  },
  'safe-u': {
    label: 'Safe-U',
    focus: 'Riesgo humano y ciber-riesgo en números',
    accent: 'bg-sky-500',
  },
  picante: {
    label: 'Picante',
    focus: 'Founders, pitch y selección de equipos',
    accent: 'bg-pink-500',
  },
  fardo: {
    label: 'Fardo',
    focus: 'Presencia de marca en motores de IA',
    accent: 'bg-violet-500',
  },
  'talo-pay': {
    label: 'Talo Pay',
    focus: 'Cobros y conciliación por transferencia',
    accent: 'bg-green-500',
  },
};

export const categoryLabel = (category: ProductCategory) => CATEGORY_INFO[category].label;
