import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/client';
import { orders, profiles } from '@/db/schema';
import { getProfile, getShippingAddressForOrder, upsertProfile } from '@/features/profile/dal';
import { profileSchema, type ProfileInput } from '@/features/profile/schemas';

const valid: ProfileInput = {
  fullName: 'José Ñandú',
  street: 'Av. 9 de Julio 1234, 3° B',
  city: 'San Miguel de Tucumán',
  province: 'Tucumán',
  postalCode: 'T4000',
};

const XSS_PAYLOADS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '"><img src=x onerror=alert(1)>',
  '" onmouseover="alert(1)',
  'javascript:alert(1)',
];

beforeEach(async () => {
  await db.execute(sql`truncate table order_items, coupon_redemptions, payment_events, orders, profiles cascade`);
});

describe('profileSchema', () => {
  it('acepta una dirección argentina normal y la devuelve normalizada', () => {
    const parsed = profileSchema.parse({ ...valid, fullName: '  José   Ñandú ', postalCode: ' t4000 ' });
    expect(parsed).toEqual(valid);
  });

  it('acepta el CPA largo', () => {
    expect(profileSchema.parse({ ...valid, postalCode: 'c1425abc' }).postalCode).toBe('C1425ABC');
  });

  it.each(XSS_PAYLOADS)('acepta %s como nombre y como calle sin tocarlo', (payload) => {
    const parsed = profileSchema.parse({ ...valid, fullName: payload, street: payload });
    expect(parsed.fullName).toBe(payload);
    expect(parsed.street).toBe(payload);
  });

  it.each(['role', 'email_verified', 'id', 'userId', 'updatedAt'])('rechaza la clave extra %s', (key) => {
    expect(profileSchema.safeParse({ ...valid, [key]: 'admin' }).success).toBe(false);
  });

  it('rechaza __proto__ como clave propia', () => {
    const payload: unknown = JSON.parse(JSON.stringify(valid).replace('{', '{"__proto__":{"role":"admin"},'));
    expect(profileSchema.safeParse(payload).success).toBe(false);
  });

  const fields = ['fullName', 'street', 'city', 'province', 'postalCode'] as const;
  const badValues: Array<[string, unknown]> = [
    ['null', null],
    ['array', []],
    ['objeto', {}],
    ['número', 123],
    ['booleano', true],
    ['vacío', ''],
    ['solo espacios', '   \t  '],
    ['undefined', undefined],
  ];
  for (const field of fields) {
    it.each(badValues)(`rechaza ${field} con %s`, (_label, value) => {
      expect(profileSchema.safeParse({ ...valid, [field]: value }).success).toBe(false);
    });
  }

  it.each([
    ['10.000 caracteres', 'a'.repeat(10_000)],
    ['un caracter más que el máximo', 'a'.repeat(121)],
    ['emoji simple', 'Juan 😀'],
    ['emoji con ZWJ', 'Juan 👨\u200D👩\u200D👧'],
    ['bandera', 'Juan 🇦🇷'],
    ['tono de piel', 'Juan 👍🏽'],
    ['U+202E', 'Juan \u202Enimda'],
    ['U+200B', 'Ju\u200Ban'],
    ['U+200D', 'Ju\u200Dan'],
    ['byte nulo', 'Juan\u0000'],
    ['surrogate suelto', 'Juan \uD83D'],
    ['uso privado', 'Juan \uE000'],
    ['cuatro marcas combinantes', 'Juq\u0301\u0302\u0303\u0304n'],
    ['un solo caracter', 'J'],
  ])('rechaza fullName con %s', (_label, value) => {
    expect(profileSchema.safeParse({ ...valid, fullName: value }).success).toBe(false);
  });

  it('acepta hasta tres marcas combinantes seguidas', () => {
    expect(profileSchema.safeParse({ ...valid, fullName: 'Jug\u0303\u0301\u0302n' }).success).toBe(true);
  });

  it('colapsa saltos de línea y tabs a un espacio en campos de una línea', () => {
    expect(profileSchema.parse({ ...valid, street: 'Calle\nFalsa\t123' }).street).toBe('Calle Falsa 123');
  });

  it('rechaza una provincia fuera de la lista', () => {
    expect(profileSchema.safeParse({ ...valid, province: 'Montevideo' }).success).toBe(false);
  });

  it.each(['12-34', '1234;', 'A1', '123456789', '<b>1</b>', "1' OR '1"])('rechaza el código postal %s', (cp) => {
    expect(profileSchema.safeParse({ ...valid, postalCode: cp }).success).toBe(false);
  });
});

describe('upsertProfile', () => {
  it('crea y después actualiza la misma fila', async () => {
    expect(await getProfile('user_A')).toBeNull();
    expect(await upsertProfile('user_A', valid)).toEqual(valid);

    const changed: ProfileInput = { ...valid, street: 'Belgrano 55', city: 'Salta', province: 'Salta', postalCode: 'A4400' };
    expect(await upsertProfile('user_A', changed)).toEqual(changed);
    expect(await getProfile('user_A')).toEqual(changed);

    const rows = await db.select().from(profiles).where(eq(profiles.userId, 'user_A'));
    expect(rows).toHaveLength(1);
  });

  it('el DTO solo trae los cinco campos de dirección', async () => {
    await upsertProfile('user_A', valid);
    const dto = await getProfile('user_A');
    expect(Object.keys(dto ?? {}).sort()).toEqual(['city', 'fullName', 'postalCode', 'province', 'street']);
  });

  it('ignora propiedades extra que lleguen en el objeto de entrada', async () => {
    const polluted = { ...valid, userId: 'user_B', role: 'admin' } as ProfileInput;
    await upsertProfile('user_A', polluted);
    expect(await getProfile('user_A')).toEqual(valid);
    expect(await getProfile('user_B')).toBeNull();
  });

  it('dos llamadas simultáneas dejan una sola fila', async () => {
    const other: ProfileInput = { ...valid, street: 'Otra 999' };
    await Promise.all([upsertProfile('user_A', valid), upsertProfile('user_A', other)]);
    const rows = await db.select().from(profiles).where(eq(profiles.userId, 'user_A'));
    expect(rows).toHaveLength(1);
    expect([valid.street, other.street]).toContain(rows[0]?.street);
  });

  it('A no pisa el perfil de B', async () => {
    const addressB: ProfileInput = { ...valid, fullName: 'Beatriz Ejemplo', street: 'Mitre 10' };
    await upsertProfile('user_B', addressB);
    await upsertProfile('user_A', valid);
    await upsertProfile('user_A', { ...valid, street: 'Cambiada 1' });

    expect(await getProfile('user_B')).toEqual(addressB);
    expect((await getProfile('user_A'))?.street).toBe('Cambiada 1');
  });

  it('guarda los payloads XSS tal cual', async () => {
    for (const payload of XSS_PAYLOADS) {
      const input = profileSchema.parse({ ...valid, fullName: payload, street: payload });
      await upsertProfile('user_A', input);
      const stored = await getProfile('user_A');
      expect(stored?.fullName).toBe(payload);
      expect(stored?.street).toBe(payload);
    }
  });

  it('la base rechaza un campo en blanco aunque se saltee el schema', async () => {
    await expect(upsertProfile('user_A', { ...valid, city: '   ' })).rejects.toThrow();
    expect(await getProfile('user_A')).toBeNull();
  });
});

describe('getShippingAddressForOrder', () => {
  it('sin fila devuelve PROFILE_REQUIRED', async () => {
    const result = await db.transaction((tx) => getShippingAddressForOrder('user_A', tx));
    expect(result).toMatchObject({ ok: false, error: { code: 'PROFILE_REQUIRED' } });
  });

  it('con fila devuelve los cinco campos del usuario pedido y no los de otro', async () => {
    await upsertProfile('user_A', valid);
    await upsertProfile('user_B', { ...valid, street: 'De B 1' });
    const result = await db.transaction((tx) => getShippingAddressForOrder('user_A', tx));
    expect(result).toEqual({ ok: true, value: valid });
  });

  it('editar el perfil no cambia la dirección de un pedido existente', async () => {
    await upsertProfile('user_A', valid);

    const orderId = await db.transaction(async (tx) => {
      const address = await getShippingAddressForOrder('user_A', tx);
      if (!address.ok) throw new Error('el perfil debería existir');
      const [order] = await tx
        .insert(orders)
        .values({
          userId: 'user_A',
          currency: 'ARS',
          subtotalCents: 1000,
          totalCents: 1000,
          shippingAddress: address.value,
          provider: 'stripe',
          expiresAt: new Date(Date.now() + 60_000),
        })
        .returning({ id: orders.id });
      if (!order) throw new Error('no se insertó la orden');
      return order.id;
    });

    await upsertProfile('user_A', { ...valid, street: 'Mudanza 742', city: 'Rosario', province: 'Santa Fe', postalCode: 'S2000' });

    const [order] = await db.select({ shippingAddress: orders.shippingAddress }).from(orders).where(eq(orders.id, orderId));
    expect(order?.shippingAddress).toEqual(valid);
  });
});
