import { desc, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/db/client';
import { auditLog, orderItems, orders, products } from '@/db/schema';
import { listAuditForProduct } from '@/features/admin/audit';
import { getOrderForAdmin, listAllOrders } from '@/features/admin/orders-dal';
import {
  adjustProductStock,
  changeProductPrice,
  createProduct,
  getProductForAdmin,
  listProductsForAdmin,
  softDeleteProduct,
  updateProduct,
  type CreateProductInput,
} from '@/features/admin/products-dal';
import {
  adjustProductStockSchema,
  changeProductPriceSchema,
  createProductSchema,
  decimalStringToCents,
  deleteProductSchema,
  updateProductSchema,
  uploadProductImageSchema,
} from '@/features/admin/schemas';
import {
  processImage,
  resolveProductImage,
  storeProductImage,
  type ImageStore,
} from '@/features/admin/uploads';
import { getPublicProduct, listPublicProducts } from '@/features/catalog/dal';
import type { AdminUser } from '@/lib/auth/session';

const actor: AdminUser = { userId: 'user_admin_test', sessionId: 'sess_admin_test', role: 'admin' };
const IMAGE_URL = 'https://example.public.blob.vercel-storage.com/products/11111111-1111-4111-8111-111111111111.webp';
const MISSING_ID = 'c3000000-0000-4000-8000-000000000999';

const baseInput: CreateProductInput = {
  name: 'Agente de prueba',
  description: 'Línea uno\nLínea dos',
  priceCents: 150_000,
  stock: 5,
  category: 'faraday',
  status: 'published',
  imageUrl: IMAGE_URL,
};

async function newProduct(overrides: Partial<CreateProductInput> = {}): Promise<string> {
  const result = await createProduct(actor, { ...baseInput, ...overrides });
  if (!result.ok) throw new Error('No se pudo crear el producto de prueba');
  return result.value.id;
}

const auditRows = (productId: string) =>
  db.select().from(auditLog).where(eq(auditLog.entityId, productId)).orderBy(desc(auditLog.createdAt));

beforeAll(async () => {
  await db.execute(sql`truncate table products, orders, audit_log restart identity cascade`);
});

afterAll(async () => {
  await db.$client.end();
});

describe('ABM de productos con auditoría', () => {
  it('el alta deja el producto y una fila product.create con el actor', async () => {
    const id = await newProduct();
    const product = await getProductForAdmin(actor, id);
    expect(product).toMatchObject({ name: 'Agente de prueba', priceCents: 150_000, stock: 5, status: 'published' });
    const rows = await auditRows(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'product.create', entity: 'product', actorUserId: actor.userId });
    expect(rows[0]?.before).toBeNull();
    expect(rows[0]?.after).toMatchObject({ name: 'Agente de prueba', priceCents: 150_000 });
  });

  it('la edición no toca precio ni stock y audita antes y después', async () => {
    const id = await newProduct();
    const result = await updateProduct(actor, {
      id,
      name: 'Renombrado',
      description: 'Otra descripción',
      category: 'safe-u',
      status: 'draft',
    });
    expect(result.ok).toBe(true);
    const product = await getProductForAdmin(actor, id);
    expect(product).toMatchObject({
      name: 'Renombrado',
      category: 'safe-u',
      status: 'draft',
      priceCents: 150_000,
      stock: 5,
      imageUrl: IMAGE_URL,
    });
    const [last] = await auditRows(id);
    expect(last).toMatchObject({ action: 'product.update', actorUserId: actor.userId });
    expect(last?.before).toMatchObject({ name: 'Agente de prueba', status: 'published' });
    expect(last?.after).toMatchObject({ name: 'Renombrado', status: 'draft' });
    expect(await getPublicProduct(id)).toBeNull();
  });

  it('el cambio de precio deja actor, precio anterior, nuevo y fecha', async () => {
    const id = await newProduct();
    const result = await changeProductPrice(actor, { id, priceCents: 199_900 });
    expect(result.ok).toBe(true);
    expect((await getPublicProduct(id))?.priceCents).toBe(199_900);
    const [last] = await auditRows(id);
    expect(last).toMatchObject({ action: 'product.price_change', actorUserId: actor.userId });
    expect(last?.before).toMatchObject({ priceCents: 150_000 });
    expect(last?.after).toMatchObject({ priceCents: 199_900 });
    expect(last?.createdAt).toBeInstanceOf(Date);
    const history = await listAuditForProduct(actor, id);
    expect(history.map((h) => h.action)).toEqual(['product.price_change', 'product.create']);
    expect(history[0]?.before?.priceCents).toBe(150_000);
  });

  it('el ajuste de stock aplica el delta y audita', async () => {
    const id = await newProduct();
    const result = await adjustProductStock(actor, { id, delta: -3 });
    expect(result).toEqual({ ok: true, value: { id, stock: 2 } });
    const [last] = await auditRows(id);
    expect(last?.before).toMatchObject({ stock: 5 });
    expect(last?.after).toMatchObject({ stock: 2 });
  });

  it('un delta que dejaría stock negativo devuelve CONFLICT sin cambios', async () => {
    const id = await newProduct();
    const result = await adjustProductStock(actor, { id, delta: -6 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('CONFLICT');
    expect((await getProductForAdmin(actor, id))?.stock).toBe(5);
    expect(await auditRows(id)).toHaveLength(1);
  });

  it('dos ajustes concurrentes suman ambos', async () => {
    const id = await newProduct();
    const results = await Promise.all([
      adjustProductStock(actor, { id, delta: 4 }),
      adjustProductStock(actor, { id, delta: 7 }),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect((await getProductForAdmin(actor, id))?.stock).toBe(16);
  });

  it('el borrado es lógico, audita y saca el producto de todas las vistas', async () => {
    const id = await newProduct({ name: 'Para borrar' });
    const result = await softDeleteProduct(actor, id);
    expect(result.ok).toBe(true);
    expect(await getPublicProduct(id)).toBeNull();
    expect(await getProductForAdmin(actor, id)).toBeNull();
    expect((await listPublicProducts({ q: 'Para borrar', sort: 'recientes', page: 1 })).total).toBe(0);
    expect((await listProductsForAdmin(actor, 1)).items.map((p) => p.id)).not.toContain(id);
    const [row] = await db.select().from(products).where(eq(products.id, id));
    expect(row?.deletedAt).toBeInstanceOf(Date);
    expect(row?.status).toBe('draft');
    const [last] = await auditRows(id);
    expect(last).toMatchObject({ action: 'product.delete', actorUserId: actor.userId });
    expect(last?.after).toBeNull();
  });

  it('mutar un producto borrado o inexistente devuelve NOT_FOUND y no audita', async () => {
    const id = await newProduct();
    await softDeleteProduct(actor, id);
    const before = (await auditRows(id)).length;
    const attempts = await Promise.all([
      updateProduct(actor, { id, name: 'x', description: 'x', category: 'faraday', status: 'published' }),
      changeProductPrice(actor, { id, priceCents: 1 }),
      adjustProductStock(actor, { id, delta: 1 }),
      softDeleteProduct(actor, id),
      changeProductPrice(actor, { id: MISSING_ID, priceCents: 1 }),
    ]);
    for (const attempt of attempts) {
      expect(attempt.ok).toBe(false);
      if (!attempt.ok) expect(attempt.error.code).toBe('NOT_FOUND');
    }
    expect(await auditRows(id)).toHaveLength(before);
  });

  it('el listado del admin incluye borradores', async () => {
    const id = await newProduct({ status: 'draft', name: 'Borrador visible en admin' });
    const list = await listProductsForAdmin(actor, 1);
    expect(list.items.map((p) => p.id)).toContain(id);
    expect(await getPublicProduct(id)).toBeNull();
  });

  it('una URL de imagen con forma inválida la rechaza la base y no deja auditoría', async () => {
    const result = await createProduct(actor, { ...baseInput, name: 'Imagen mala', imageUrl: 'javascript:alert(1)' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('INTERNAL');
    const rows = await db.select().from(products).where(eq(products.name, 'Imagen mala'));
    expect(rows).toHaveLength(0);
  });
});

describe('pedidos en el admin', () => {
  it('borrar un producto con pedidos funciona, el pedido conserva sus ítems y el DELETE real falla', async () => {
    const productId = await newProduct({ name: 'Con historial' });
    const makeOrder = async (userId: string) => {
      const [order] = await db
        .insert(orders)
        .values({
          userId,
          status: 'paid',
          currency: 'ARS',
          subtotalCents: 300_000,
          discountCents: 0,
          totalCents: 300_000,
          shippingAddress: {
            fullName: 'Ana Prueba',
            street: 'Calle 123',
            city: 'CABA',
            province: 'Buenos Aires',
            postalCode: 'C1000',
          },
          provider: 'stripe',
          providerSessionId: `cs_test_${userId}`,
          providerPaymentId: `pi_test_${userId}`,
          expiresAt: new Date(Date.now() + 60_000),
          paidAt: new Date(),
        })
        .returning({ id: orders.id });
      if (!order) throw new Error('No se pudo crear la orden de prueba');
      await db.insert(orderItems).values({
        orderId: order.id,
        productId,
        productName: 'Con historial',
        unitPriceCents: 150_000,
        qty: 2,
        lineTotalCents: 300_000,
      });
      return order.id;
    };
    const orderA = await makeOrder('user_a');
    const orderB = await makeOrder('user_b');

    expect((await softDeleteProduct(actor, productId)).ok).toBe(true);

    const list = await listAllOrders(actor, { page: 1 });
    expect(list.items.map((o) => o.userId).sort()).toEqual(['user_a', 'user_b']);
    expect((await listAllOrders(actor, { page: 1, status: 'pending' })).total).toBe(0);
    expect((await listAllOrders(actor, { page: 1, status: 'paid' })).total).toBe(2);

    const detail = await getOrderForAdmin(actor, orderA);
    expect(detail?.items).toEqual([
      { productName: 'Con historial', unitPriceCents: 150_000, qty: 2, lineTotalCents: 300_000 },
    ]);
    expect(detail?.shippingAddress.fullName).toBe('Ana Prueba');
    const serialized = JSON.stringify([list, detail, await getOrderForAdmin(actor, orderB)]);
    expect(serialized).not.toContain('cs_test_');
    expect(serialized).not.toContain('pi_test_');
    expect(serialized).not.toContain('providerSessionId');
    expect(serialized).not.toContain('providerPaymentId');
    expect(await getOrderForAdmin(actor, MISSING_ID)).toBeNull();

    await expect(db.delete(products).where(eq(products.id, productId))).rejects.toThrow();
  });
});

describe('schemas del admin', () => {
  const valid = {
    name: 'Agente',
    description: 'Hace cosas',
    price: '1234,50',
    stock: 3,
    category: 'faraday',
    status: 'draft',
    imageId: '11111111-1111-4111-8111-111111111111',
  };

  it('convierte precios con aritmética entera', () => {
    expect(decimalStringToCents('0.1') + decimalStringToCents('0.2')).toBe(30);
    expect(decimalStringToCents('1234')).toBe(123_400);
    expect(decimalStringToCents('1234.5')).toBe(123_450);
    expect(decimalStringToCents('1234,05')).toBe(123_405);
    expect(createProductSchema.parse(valid).price).toBe(123_450);
  });

  it.each(['1.234', '-5', '1e5', 'abc', '', '0', '0,00', '12345678', '1 000', '10.5.1'])(
    'rechaza el precio %s',
    (price) => {
      expect(changeProductPriceSchema.safeParse({ id: valid.imageId, price }).success).toBe(false);
    },
  );

  it('rechaza campos de más (mass assignment)', () => {
    expect(createProductSchema.safeParse({ ...valid, id: valid.imageId }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...valid, imageUrl: 'https://evil.example/a.png' }).success).toBe(false);
    const update = { id: valid.imageId, name: 'a', description: 'b', category: 'faraday', status: 'draft' };
    expect(updateProductSchema.safeParse(update).success).toBe(true);
    expect(updateProductSchema.safeParse({ ...update, priceCents: 1 }).success).toBe(false);
    expect(updateProductSchema.safeParse({ ...update, deletedAt: null }).success).toBe(false);
    expect(deleteProductSchema.safeParse({ id: valid.imageId, actorUserId: 'x' }).success).toBe(false);
    expect(adjustProductStockSchema.safeParse({ id: valid.imageId, delta: 1, stock: 99 }).success).toBe(false);
  });

  it('valida texto, categoría, stock y delta', () => {
    expect(createProductSchema.safeParse({ ...valid, name: 'a\u0000b' }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...valid, name: 'dos\nlíneas' }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...valid, description: 'a\u0000b' }).success).toBe(false);
    expect(createProductSchema.parse({ ...valid, description: 'uno\r\ndos' }).description).toBe('uno\ndos');
    expect(createProductSchema.safeParse({ ...valid, category: 'otra' }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...valid, stock: -1 }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...valid, stock: 1.5 }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...valid, imageId: '../../etc/passwd' }).success).toBe(false);
    expect(adjustProductStockSchema.safeParse({ id: valid.imageId, delta: 0 }).success).toBe(false);
    expect(adjustProductStockSchema.safeParse({ id: valid.imageId, delta: 1.5 }).success).toBe(false);
  });

  it('el FormData de subida admite un único campo file', () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'a.png');
    const good = new FormData();
    good.set('file', file);
    expect(uploadProductImageSchema.safeParse(good).success).toBe(true);

    const extra = new FormData();
    extra.set('file', file);
    extra.set('pathname', '../../evil.php');
    expect(uploadProductImageSchema.safeParse(extra).success).toBe(false);

    const twice = new FormData();
    twice.append('file', file);
    twice.append('file', file);
    expect(uploadProductImageSchema.safeParse(twice).success).toBe(false);

    const text = new FormData();
    text.set('file', 'no soy un archivo');
    expect(uploadProductImageSchema.safeParse(text).success).toBe(false);
    expect(uploadProductImageSchema.safeParse({ file }).success).toBe(false);
  });
});

describe('pipeline de imagen', () => {
  const canvas = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: { r: 200, g: 60, b: 30 } } });

  const expectRejected = async (input: Buffer, reason: string) => {
    const result = await processImage(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.reason).toBe(reason);
  };

  it.each(['png', 'jpeg', 'webp'] as const)('acepta %s y lo devuelve como WebP sin metadatos', async (format) => {
    const input = await canvas(640, 480)
      .withExif({ IFD0: { Copyright: 'dato-privado', Artist: 'autor-secreto' } })
      .toFormat(format)
      .toBuffer();
    const result = await processImage(input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const meta = await sharp(result.value.bytes).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(640);
    expect(meta.exif).toBeUndefined();
    expect(result.value.bytes.includes('autor-secreto')).toBe(false);
  });

  it('achica las imágenes grandes a 1200 px de lado', async () => {
    const result = await processImage(await canvas(3000, 1500).jpeg().toBuffer());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const meta = await sharp(result.value.bytes).metadata();
    expect(meta.width).toBe(1200);
    expect(meta.height).toBe(600);
  });

  it('rechaza archivos que no son imagen', async () => {
    await expectRejected(Buffer.from('<?php system($_GET["c"]); ?>'), 'type');
    await expectRejected(Buffer.from('<!doctype html><html><script>alert(1)</script></html>'), 'type');
    await expectRejected(Buffer.from('%PDF-1.7 no soy una imagen'), 'type');
  });

  it('rechaza un SVG con script', async () => {
    const svg = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><script>alert(1)</script></svg>';
    await expectRejected(Buffer.from(svg), 'type');
  });

  it('rechaza formatos fuera de la allowlist, vacíos, chicos y truncados', async () => {
    await expectRejected(await canvas(400, 400).gif().toBuffer(), 'type');
    await expectRejected(Buffer.alloc(0), 'size');
    await expectRejected(Buffer.alloc(4 * 1024 * 1024 + 1), 'size');
    await expectRejected(await canvas(100, 100).png().toBuffer(), 'dimensions');
    const png = await canvas(640, 480).png().toBuffer();
    await expectRejected(png.subarray(0, 60), 'decode');
  });

  it('rechaza una imagen que supera el límite de píxeles', async () => {
    const bomb = await sharp({
      create: { width: 6000, height: 5000, channels: 3, background: { r: 0, g: 0, b: 0 } },
      limitInputPixels: false,
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(bomb.length).toBeLessThan(4 * 1024 * 1024);
    await expectRejected(bomb, 'decode');
  });

  it('un JPEG con PHP pegado al final sale sin el PHP', async () => {
    const polyglot = Buffer.concat([await canvas(400, 400).jpeg().toBuffer(), Buffer.from('<?php echo "pwn"; ?>')]);
    const result = await processImage(polyglot);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.bytes.includes('<?php')).toBe(false);
  });

  it('guarda con un nombre generado en el servidor y resuelve solo lo que existe', async () => {
    const saved = new Map<string, Buffer>();
    const store: ImageStore = {
      put: async (pathname, bytes) => {
        saved.set(pathname, bytes);
      },
      exists: async (pathname) => saved.has(pathname),
    };
    const stored = await storeProductImage(Buffer.from('webp'), store);
    expect(stored.ok).toBe(true);
    if (!stored.ok) return;
    expect([...saved.keys()]).toEqual([`products/${stored.value.imageId}.webp`]);
    expect(stored.value.imageId).toMatch(/^[0-9a-f-]{36}$/);
    expect(stored.value.url).toBe(
      `https://example.public.blob.vercel-storage.com/products/${stored.value.imageId}.webp`,
    );

    expect(await resolveProductImage(stored.value.imageId, store)).toEqual({ ok: true, value: { url: stored.value.url } });
    const missing = await resolveProductImage(MISSING_ID, store);
    expect(missing.ok).toBe(false);
    const traversal = await resolveProductImage('../../secret', store);
    expect(traversal.ok).toBe(false);

    const failing: ImageStore = {
      put: async () => {
        throw new Error('sin red');
      },
      exists: async () => false,
    };
    const failed = await storeProductImage(Buffer.from('webp'), failing);
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error.code).toBe('INTERNAL');
  });
});
