import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/client';
import { products, reviews } from '@/db/schema';
import { reviewAuthorName } from '@/features/reviews/author-name';
import { createReview, getReviewByUser, listReviewsForAdmin, listReviewsForProduct } from '@/features/reviews/dal';
import { createReviewSchema } from '@/features/reviews/schemas';

const XSS_PAYLOADS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<svg onload=alert(1)>',
  'javascript:alert(1)',
  '[click](javascript:alert(1))',
  '"><img src=x onerror=alert(1)>',
  '" onmouseover="alert(1)',
  '</script><script>alert(1)</script>',
  '</textarea><script>alert(1)</script>',
  "{{constructor.constructor('alert(1)')()}}",
  '<a href="javascript:alert(1)">x</a>',
];

type ProductOverrides = { status?: 'draft' | 'published'; deletedAt?: Date | null; name?: string };

async function seedProduct(overrides: ProductOverrides = {}): Promise<string> {
  const [row] = await db
    .insert(products)
    .values({
      name: overrides.name ?? 'Agente de prueba',
      description: 'Descripción',
      priceCents: 1000,
      stock: 5,
      category: 'faraday',
      imageUrl: '/products/agente-de-prueba.webp',
      status: overrides.status ?? 'published',
      deletedAt: overrides.deletedAt ?? null,
    })
    .returning({ id: products.id });
  if (!row) throw new Error('no se insertó el producto');
  return row.id;
}

const reviewInput = (userId: string, productId: string, body: string) => ({
  productId,
  body,
  authorName: reviewAuthorName(userId),
});

beforeEach(async () => {
  await db.execute(sql`truncate table reviews, cart_items, order_items, products cascade`);
});

describe('createReviewSchema', () => {
  const productId = randomUUID();

  it.each(['author_id', 'authorId', 'userId', 'authorName', 'rating', 'createdAt'])('rechaza la clave extra %s', (key) => {
    expect(createReviewSchema.safeParse({ productId, body: 'Muy bueno', [key]: 'x' }).success).toBe(false);
  });

  it.each(['no-es-uuid', '', '1', "' or 1=1 --", null, 42])('rechaza productId %s', (value) => {
    expect(createReviewSchema.safeParse({ productId: value, body: 'Muy bueno' }).success).toBe(false);
  });

  it.each([
    ['vacío', ''],
    ['solo espacios', '      '],
    ['solo saltos', '\n\n\n\n'],
    ['solo U+200D', '\u200D\u200D\u200D\u200D'],
    ['solo símbolos', '!!! ???'],
    ['2 caracteres', 'ok'],
    ['2001 caracteres', 'a'.repeat(2001)],
    ['U+202E', 'Muy bueno \u202Eonam'],
    ['U+200B', 'Muy\u200Bbueno'],
    ['byte nulo', 'Muy bueno\u0000'],
    ['surrogate suelto', 'Muy bueno \uD83D'],
    ['cuatro marcas combinantes', 'Buenq\u0301\u0302\u0303\u0304'],
    ['null', null],
    ['array', ['Muy bueno']],
    ['objeto', { text: 'Muy bueno' }],
    ['número', 12345],
  ])('rechaza el cuerpo con %s', (_label, body) => {
    expect(createReviewSchema.safeParse({ productId, body }).success).toBe(false);
  });

  it('rechaza 1 MB sin normalizarlo', () => {
    const huge = 'a\u0301'.repeat(512 * 1024);
    const started = performance.now();
    const result = createReviewSchema.safeParse({ productId, body: huge });
    expect(result.success).toBe(false);
    expect(performance.now() - started).toBeLessThan(50);
  });

  it('acepta exactamente 2000 caracteres', () => {
    expect(createReviewSchema.safeParse({ productId, body: 'a'.repeat(2000) }).success).toBe(true);
  });

  it.each(XSS_PAYLOADS)('acepta %s sin tocarlo', (payload) => {
    expect(createReviewSchema.parse({ productId, body: payload }).body).toBe(payload);
  });

  it('acepta emojis, incluso compuestos con ZWJ', () => {
    const body = 'Excelente 👨\u200D👩\u200D👧 🇦🇷 👍🏽';
    expect(createReviewSchema.parse({ productId, body }).body).toBe(body);
  });

  it('conserva dos párrafos y colapsa el resto del espaciado', () => {
    const parsed = createReviewSchema.parse({ productId, body: '  Primer   párrafo.\r\n \r\n\r\n\n\tSegundo párrafo. ' });
    expect(parsed.body).toBe('Primer párrafo.\n\nSegundo párrafo.');
  });
});

describe('createReview', () => {
  it('publica con el user_id y el author_name que pasa el servidor', async () => {
    const productId = await seedProduct();
    const result = await createReview('user_A', reviewInput('user_A', productId, 'Muy bueno'));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.authorName).toBe(reviewAuthorName('user_A'));
    expect(result.value.createdAt).toBeInstanceOf(Date);
    expect(Number.isNaN(result.value.createdAt.getTime())).toBe(false);
    expect(Math.abs(result.value.createdAt.getTime() - Date.now())).toBeLessThan(60_000);

    const [row] = await db.select().from(reviews).where(eq(reviews.id, result.value.id));
    expect(row).toMatchObject({ productId, userId: 'user_A', authorName: reviewAuthorName('user_A'), body: 'Muy bueno' });
  });

  it.each(XSS_PAYLOADS)('guarda %s tal cual', async (payload) => {
    const productId = await seedProduct();
    const body = createReviewSchema.parse({ productId, body: payload }).body;
    const result = await createReview('user_A', reviewInput('user_A', productId, body));
    expect(result.ok).toBe(true);
    const [listed] = await listReviewsForProduct(productId);
    expect(listed?.body).toBe(payload);
  });

  it('producto inexistente, en borrador o borrado dan el mismo NOT_FOUND y no escriben', async () => {
    const draftId = await seedProduct({ status: 'draft' });
    const deletedId = await seedProduct({ deletedAt: new Date() });
    const missingId = randomUUID();

    const results = await Promise.all(
      [missingId, draftId, deletedId].map((id) => createReview('user_A', reviewInput('user_A', id, 'Muy bueno'))),
    );

    for (const result of results) expect(result).toEqual(results[0]);
    expect(results[0]).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await db.select().from(reviews)).toHaveLength(0);
  });

  it('el segundo intento da CONFLICT y deja intacta la primera', async () => {
    const productId = await seedProduct();
    const first = await createReview('user_A', reviewInput('user_A', productId, 'Primera'));
    const second = await createReview('user_A', reviewInput('user_A', productId, 'Segunda'));

    expect(first.ok).toBe(true);
    expect(second).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    const rows = await db.select().from(reviews).where(eq(reviews.productId, productId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.body).toBe('Primera');
  });

  it('el índice único rechaza un insert directo duplicado', async () => {
    const productId = await seedProduct();
    await createReview('user_A', reviewInput('user_A', productId, 'Primera'));
    await expect(
      db.insert(reviews).values({ productId, userId: 'user_A', authorName: 'Cliente 0000', body: 'Duplicada' }),
    ).rejects.toThrow();
  });

  it('20 en paralelo del mismo usuario y producto dejan exactamente una fila', async () => {
    const productId = await seedProduct();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => createReview('user_A', reviewInput('user_A', productId, `Intento ${i}`))),
    );

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error.code === 'CONFLICT')).toHaveLength(19);
    expect(await db.select().from(reviews).where(eq(reviews.productId, productId))).toHaveLength(1);
  });

  it('usuarios distintos opinan sobre el mismo producto y cada uno ve solo la suya como propia', async () => {
    const productId = await seedProduct();
    const otherProductId = await seedProduct({ name: 'Otro agente' });
    await createReview('user_A', reviewInput('user_A', productId, 'De A'));
    await createReview('user_B', reviewInput('user_B', productId, 'De B'));

    expect((await getReviewByUser('user_A', productId))?.body).toBe('De A');
    expect((await getReviewByUser('user_B', productId))?.body).toBe('De B');
    expect(await getReviewByUser('user_C', productId)).toBeNull();
    expect(await getReviewByUser('user_A', otherProductId)).toBeNull();
  });

  it('la base rechaza un cuerpo de más de 2000 caracteres aunque se saltee el schema', async () => {
    const productId = await seedProduct();
    await expect(createReview('user_A', reviewInput('user_A', productId, 'a'.repeat(2001)))).rejects.toThrow();
    expect(await db.select().from(reviews)).toHaveLength(0);
  });
});

describe('listReviewsForProduct', () => {
  it('devuelve como máximo 50, en orden descendente, solo del producto y sin userId', async () => {
    const productId = await seedProduct();
    const otherProductId = await seedProduct({ name: 'Otro agente' });
    const base = Date.now();
    await db.insert(reviews).values(
      Array.from({ length: 55 }, (_, i) => ({
        productId,
        userId: `user_${i}`,
        authorName: reviewAuthorName(`user_${i}`),
        body: `Reseña ${i}`,
        createdAt: new Date(base - i * 1000),
      })),
    );
    await createReview('user_X', reviewInput('user_X', otherProductId, 'De otro producto'));

    const listed = await listReviewsForProduct(productId);
    expect(listed).toHaveLength(50);
    expect(listed[0]?.body).toBe('Reseña 0');
    expect(listed[49]?.body).toBe('Reseña 49');
    for (const review of listed) {
      expect(Object.keys(review).sort()).toEqual(['authorName', 'body', 'createdAt', 'id']);
    }
  });
});

describe('listReviewsForAdmin', () => {
  it('trae producto, autor y userId, de la más nueva a la más vieja', async () => {
    const productId = await seedProduct({ name: 'Agente Faraday' });
    await db.insert(reviews).values([
      { productId, userId: 'user_A', authorName: reviewAuthorName('user_A'), body: 'Vieja', createdAt: new Date(Date.now() - 5000) },
      { productId, userId: 'user_B', authorName: reviewAuthorName('user_B'), body: 'Nueva' },
    ]);

    const listed = await listReviewsForAdmin();
    expect(listed.map((r) => r.body)).toEqual(['Nueva', 'Vieja']);
    expect(listed[0]).toMatchObject({ productId, productName: 'Agente Faraday', userId: 'user_B' });
  });
});

describe('reviewAuthorName', () => {
  it('es determinista, con formato Cliente XXXX, y no contiene el userId', () => {
    const name = reviewAuthorName('user_2abcDEF');
    expect(name).toBe(reviewAuthorName('user_2abcDEF'));
    expect(name).toMatch(/^Cliente [0-9A-F]{4}$/);
    expect(name).not.toContain('user_2abcDEF');
    expect(reviewAuthorName('user_otro')).not.toBe(name);
  });
});
