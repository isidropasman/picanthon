import { z } from 'zod';
import { PRODUCT_CATEGORIES } from '@/db/schema';

export const MAX_PRICE_CENTS = 100_000_000;
export const MAX_STOCK = 100_000;
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const ORDER_STATUSES = ['pending', 'paid', 'cancelled', 'expired'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

const NO_CONTROL = /^[^\u0000-\u001f\u007f]*$/;
const NO_CONTROL_MULTILINE = /^[^\u0000-\u0009\u000b-\u001f\u007f]*$/;
const PRICE_FORMAT = /^\d{1,7}([.,]\d{1,2})?$/;

// Aritmética entera: un monto nunca pasa por coma flotante.
export function decimalStringToCents(value: string): number {
  if (!PRICE_FORMAT.test(value)) throw new Error('Formato de precio inválido');
  const [whole = '0', fraction = ''] = value.split(/[.,]/);
  return Number.parseInt(whole, 10) * 100 + Number.parseInt(fraction.padEnd(2, '0'), 10);
}

const name = z.string().trim().min(1).max(120).regex(NO_CONTROL);
const description = z
  .string()
  .transform((s) => s.replace(/\r\n?/g, '\n'))
  .pipe(z.string().trim().min(1).max(2000).regex(NO_CONTROL_MULTILINE));
const category = z.enum(PRODUCT_CATEGORIES);
const status = z.enum(['draft', 'published']);
const stock = z.number().int().min(0).max(MAX_STOCK);
const priceCents = z
  .string()
  .regex(PRICE_FORMAT)
  .transform(decimalStringToCents)
  .pipe(z.number().int().min(1).max(MAX_PRICE_CENTS));

export const createProductSchema = z.strictObject({
  name,
  description,
  price: priceCents,
  stock,
  category,
  status,
  imageId: z.uuid(),
});

export const updateProductSchema = z.strictObject({
  id: z.uuid(),
  name,
  description,
  category,
  status,
  imageId: z.uuid().optional(),
});

export const changeProductPriceSchema = z.strictObject({ id: z.uuid(), price: priceCents });

export const adjustProductStockSchema = z.strictObject({
  id: z.uuid(),
  delta: z
    .number()
    .int()
    .min(-MAX_STOCK)
    .max(MAX_STOCK)
    .refine((d) => d !== 0),
});

export const deleteProductSchema = z.strictObject({ id: z.uuid() });

// FormData no es un objeto plano: la estrictez se exige a mano (un único campo `file`, nada más).
export const uploadProductImageSchema = z.instanceof(FormData).transform((form, ctx) => {
  const entries = Array.from(form.entries());
  const first = entries[0];
  if (entries.length !== 1 || !first || first[0] !== 'file' || !(first[1] instanceof File)) {
    ctx.addIssue({ code: 'custom', message: 'Se espera un único campo file' });
    return z.NEVER;
  }
  return { file: first[1] };
});

const pageParam = (max: number) =>
  z
    .string()
    .regex(/^[1-9]\d{0,2}$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(max))
    .catch(1);

const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

const adminListQuerySchema = z.object({
  pagina: pageParam(500),
  estado: z.enum(ORDER_STATUSES).optional().catch(undefined),
});

export function parseAdminListQuery(sp: Record<string, string | string[] | undefined>): {
  page: number;
  status?: OrderStatus;
} {
  const r = adminListQuerySchema.parse({ pagina: one(sp.pagina), estado: one(sp.estado) });
  return { page: r.pagina, status: r.estado };
}
