import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/db/client';
import { products } from '@/db/schema';
import { getPublicProduct, listPublicProducts } from '@/features/catalog/dal';
import { MAX_PAGE, MAX_Q, PAGE_SIZE, parseCatalogQuery } from '@/features/catalog/schemas';

const id = (n: number) => `b2000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DRAFT_ID = id(101);
const DELETED_ID = id(102);
const PUBLISHED_COUNT = 14;
const SQLI_PAYLOADS = ["' OR '1'='1", "'; DROP TABLE products; --", "' UNION SELECT NULL,NULL,NULL--"];

beforeAll(async () => {
  await db.execute(sql`truncate table products, orders, audit_log restart identity cascade`);
  const base = Date.UTC(2026, 0, 1);
  await db.insert(products).values([
    ...Array.from({ length: PUBLISHED_COUNT }, (_, i) => ({
      id: id(i + 1),
      name: `Agente ${String(i + 1).padStart(2, '0')}`,
      description: i === 0 ? 'Descripción con 100% de cobertura y guion_bajo' : 'Descripción común',
      priceCents: (i + 1) * 1000,
      stock: i === 1 ? 0 : 5,
      category: i < 4 ? ('faraday' as const) : ('safe-u' as const),
      imageUrl: '/products/test.webp',
      status: 'published' as const,
      createdAt: new Date(base + i * 60_000),
    })),
    {
      id: DRAFT_ID,
      name: 'Borrador secreto',
      description: 'No publicado',
      priceCents: 500,
      stock: 3,
      category: 'faraday' as const,
      imageUrl: '/products/test.webp',
      status: 'draft' as const,
    },
    {
      id: DELETED_ID,
      name: 'Borrado secreto',
      description: 'Dado de baja',
      priceCents: 500,
      stock: 3,
      category: 'faraday' as const,
      imageUrl: '/products/test.webp',
      status: 'published' as const,
      deletedAt: new Date(),
    },
  ]);
});

afterAll(async () => {
  await db.$client.end();
});

describe('parseCatalogQuery', () => {
  it('acepta valores válidos', () => {
    expect(parseCatalogQuery({ q: ' triager ', categoria: 'safe-u', orden: 'precio_desc', pagina: '3' })).toEqual({
      q: 'triager',
      category: 'safe-u',
      sort: 'precio_desc',
      page: 3,
    });
  });

  it('un orden o categoría inválidos caen al default', () => {
    for (const orden of ['price;DROP TABLE products', 'cualquiercosa', 'created_at desc', '']) {
      expect(parseCatalogQuery({ orden }).sort).toBe('recientes');
    }
    expect(parseCatalogQuery({ categoria: "faraday' OR 1=1" }).category).toBeUndefined();
  });

  it('una página inválida cae a 1 y el tope es MAX_PAGE', () => {
    for (const pagina of ['-1', '0', '1.5', 'abc', '999', '51', '1e1', ' 2']) {
      expect(parseCatalogQuery({ pagina }).page).toBe(1);
    }
    expect(parseCatalogQuery({ pagina: String(MAX_PAGE) }).page).toBe(MAX_PAGE);
  });

  it('recorta q y neutraliza caracteres de control', () => {
    expect(parseCatalogQuery({ q: 'a'.repeat(500) }).q).toHaveLength(MAX_Q);
    expect(parseCatalogQuery({ q: 'ab\u0000cd' }).q).toBe('ab cd');
    expect(parseCatalogQuery({ q: '\u0000' }).q).toBeUndefined();
    expect(parseCatalogQuery({ q: '   ' }).q).toBeUndefined();
  });

  it('trata parámetros repetidos como ausentes e ignora los desconocidos', () => {
    expect(parseCatalogQuery({ q: ['a', 'b'], orden: ['nombre', 'precio_asc'], pagina: ['2', '3'] })).toEqual({
      q: undefined,
      category: undefined,
      sort: 'recientes',
      page: 1,
    });
    expect(parseCatalogQuery({ limit: '100000', sort: 'id', user_id: '1' })).toEqual({
      q: undefined,
      category: undefined,
      sort: 'recientes',
      page: 1,
    });
  });
});

describe('listPublicProducts', () => {
  it('nunca devuelve borradores ni borrados y respeta el tamaño de página', async () => {
    const first = await listPublicProducts({ sort: 'recientes', page: 1 });
    const second = await listPublicProducts({ sort: 'recientes', page: 2 });
    expect(first.total).toBe(PUBLISHED_COUNT);
    expect(first.totalPages).toBe(2);
    expect(first.items).toHaveLength(PAGE_SIZE);
    expect(second.items).toHaveLength(PUBLISHED_COUNT - PAGE_SIZE);
    const ids = [...first.items, ...second.items].map((p) => p.id);
    expect(new Set(ids).size).toBe(PUBLISHED_COUNT);
    expect(ids).not.toContain(DRAFT_ID);
    expect(ids).not.toContain(DELETED_ID);
  });

  it('buscar el nombre de un borrador o de un borrado no devuelve nada', async () => {
    expect((await listPublicProducts({ q: 'secreto', sort: 'recientes', page: 1 })).total).toBe(0);
  });

  it('el DTO de la grilla solo trae los campos públicos', async () => {
    const { items } = await listPublicProducts({ sort: 'recientes', page: 1 });
    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual(['category', 'id', 'imageUrl', 'inStock', 'name', 'priceCents']);
    }
    const cheapest = await listPublicProducts({ sort: 'precio_asc', page: 1 });
    expect(cheapest.items.find((p) => p.id === id(2))?.inStock).toBe(false);
    expect(cheapest.items.find((p) => p.id === id(1))?.inStock).toBe(true);
  });

  it.each(SQLI_PAYLOADS)('el payload de SQLi %s devuelve vacío sin error', async (payload) => {
    const result = await listPublicProducts({ ...parseCatalogQuery({ q: payload }) });
    expect(result.total).toBe(0);
    expect(result.items).toEqual([]);
  });

  it('la tabla sigue en pie después de los payloads', async () => {
    expect((await listPublicProducts({ sort: 'recientes', page: 1 })).total).toBe(PUBLISHED_COUNT);
  });

  it('% y _ se buscan como texto, no como comodines', async () => {
    expect((await listPublicProducts({ q: '%', sort: 'recientes', page: 1 })).total).toBe(1);
    expect((await listPublicProducts({ q: '_', sort: 'recientes', page: 1 })).total).toBe(1);
    expect((await listPublicProducts({ q: '\\', sort: 'recientes', page: 1 })).total).toBe(0);
  });

  it('un byte nulo en q no rompe la query', async () => {
    const result = await listPublicProducts(parseCatalogQuery({ q: 'Agente\u000001' }));
    expect(result.total).toBe(1);
  });

  it('busca por texto sin distinguir mayúsculas y filtra por categoría', async () => {
    expect((await listPublicProducts({ q: 'aGENTE 03', sort: 'recientes', page: 1 })).items[0]?.id).toBe(id(3));
    const faraday = await listPublicProducts({ category: 'faraday', sort: 'recientes', page: 1 });
    expect(faraday.total).toBe(4);
    expect(faraday.items.every((p) => p.category === 'faraday')).toBe(true);
    expect((await listPublicProducts({ category: 'fardo', sort: 'recientes', page: 1 })).total).toBe(0);
  });

  it('aplica cada orden de la allowlist', async () => {
    const prices = async (sort: 'precio_asc' | 'precio_desc') =>
      (await listPublicProducts({ sort, page: 1 })).items.map((p) => p.priceCents);
    const asc = await prices('precio_asc');
    const desc = await prices('precio_desc');
    expect(asc).toEqual([...asc].sort((a, b) => a - b));
    expect(asc[0]).toBe(1000);
    expect(desc).toEqual([...desc].sort((a, b) => b - a));
    expect(desc[0]).toBe(PUBLISHED_COUNT * 1000);
    const names = (await listPublicProducts({ sort: 'nombre', page: 1 })).items.map((p) => p.name);
    expect(names[0]).toBe('Agente 01');
    const recent = await listPublicProducts({ sort: 'recientes', page: 1 });
    expect(recent.items[0]?.id).toBe(id(PUBLISHED_COUNT));
  });

  it('una página fuera de rango devuelve lista vacía', async () => {
    const result = await listPublicProducts({ sort: 'recientes', page: 40 });
    expect(result.items).toEqual([]);
    expect(result.total).toBe(PUBLISHED_COUNT);
  });
});

describe('getPublicProduct', () => {
  it('devuelve un publicado sin campos internos', async () => {
    const product = await getPublicProduct(id(1));
    expect(product).not.toBeNull();
    expect(Object.keys(product ?? {}).sort()).toEqual([
      'category',
      'description',
      'id',
      'imageUrl',
      'name',
      'priceCents',
      'stock',
    ]);
  });

  it('borrador, borrado e inexistente devuelven null', async () => {
    expect(await getPublicProduct(DRAFT_ID)).toBeNull();
    expect(await getPublicProduct(DELETED_ID)).toBeNull();
    expect(await getPublicProduct(id(999))).toBeNull();
  });
});
