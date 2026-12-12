import { z } from 'zod';
import { singleLine } from '@/lib/text';

export const PROVINCES = [
  'Buenos Aires',
  'CABA',
  'Catamarca',
  'Chaco',
  'Chubut',
  'Córdoba',
  'Corrientes',
  'Entre Ríos',
  'Formosa',
  'Jujuy',
  'La Pampa',
  'La Rioja',
  'Mendoza',
  'Misiones',
  'Neuquén',
  'Río Negro',
  'Salta',
  'San Juan',
  'San Luis',
  'Santa Cruz',
  'Santa Fe',
  'Santiago del Estero',
  'Tierra del Fuego',
  'Tucumán',
] as const;

export const profileSchema = z.strictObject({
  fullName: singleLine({ min: 2, max: 120 }),
  street: singleLine({ min: 3, max: 160 }),
  city: singleLine({ min: 2, max: 80 }),
  province: z.enum(PROVINCES),
  postalCode: z
    .string()
    .max(12)
    .transform((s) => s.trim().toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{4,8}$/)),
});

export type ProfileInput = z.infer<typeof profileSchema>;
