# 00 · Fundaciones

Contrato común de los cuatro specs de slice. Lo que está acá no se redefine en otro spec: se referencia. Los ítems del checklist se citan por número según [`docs/security/checklist.md`](../security/checklist.md).

Todo lo marcado **[NV]** es un supuesto no verificado; la lista completa está en la sección 10.

---

## 1. Decisiones fijas y versiones

| Pieza | Decisión | Estado |
| --- | --- | --- |
| Framework | Next.js 16.x (última estable al instalar), App Router, TypeScript `strict`, `src/` | Verificado: 16.x es la línea actual |
| Interceptor de requests | `src/proxy.ts`. En Next.js 16 `middleware.ts` está deprecado y renombrado a `proxy`; corre en runtime Node.js | Verificado en docs de Next.js y de Clerk |
| React | 19.x en el último patch (React2Shell, CVE-2025-55182) | Versión exacta se fija al instalar |
| Auth | `@clerk/nextjs` 7.x. `clerkMiddleware()` exportado desde `proxy.ts`, con `contentSecurityPolicy: { strict: true, directives }` | Opción verificada en docs de Clerk; directivas por defecto exactas **[NV]** |
| Base | Neon Postgres + `drizzle-orm` con driver `node-postgres` (`pg`) y la URL con pooler de Neon | Elegido porque necesitamos transacciones interactivas y el mismo driver contra Postgres local en CI. Comportamiento del pool en Vercel **[NV]** |
| Mutaciones | Server Actions vía `next-safe-action` 8.x (8.5.x al momento) | Requiere Next ≥ 14; compatibilidad explícita con Next 16 **[NV]** |
| Lecturas | Server Components que llaman a la DAL. No hay API JSON pública | — |
| Única ruta HTTP propia | `POST /api/webhooks/pagos` | — |
| Validación | `zod` 4, schemas estrictos (`z.strictObject`) en cada borde | — |
| Rate limit | `@upstash/ratelimit` sobre Upstash Redis | — |
| Bots | `botid` (BotID básico de Vercel) en checkout, cupón y reseñas | Básico gratis en todos los planes: verificado |
| Imágenes | Vercel Blob público, solo escribe el admin; `file-type` + `sharp` | — |
| Pagos | Checkout hospedado. Proveedor sin definir: Stripe Checkout o Mercado Pago Checkout Pro | **Decisión abierta** |
| Env | `@t3-oss/env-nextjs` en `src/env.ts` | — |
| Paquetes | pnpm 11, `--frozen-lockfile` en CI | — |
| Node | 24.x fijado en `engines` | Compatibilidad de `sharp` con el runtime de Vercel **[NV]** |
| Idioma | URLs y textos de UI en español; identificadores de código en inglés | — |

Reglas de código (del CLAUDE.md del equipo): sin `any`; errores de dominio como `Result` discriminado y `throw` solo para errores de programación; imports explícitos sin barrels; validar solo en los bordes; tests contra base real, sin mocks de DB; sin `console.log`.

**Extras: ninguno.** Sin login social, passkeys, carrito de invitado, wishlist, newsletter, API pública, avatar, ABM de cupones en el admin (los cupones se cargan por seed), ni webhooks de Clerk.

---

## 2. Estructura de carpetas y dueños

Dueños: **A** plataforma, auth, perfil y reseñas (funciones 1, 8, 9) · **B** catálogo y admin (2, 3, 10) · **C** carrito, cupón, checkout y pedidos (4, 5, 6, 7).

```
src/
  proxy.ts                                  A
  env.ts                                    A
  instrumentation-client.ts                 A   (initBotId)
  types/clerk.d.ts                          A   (CustomJwtSessionClaims)
  db/
    schema.ts                               compartido (cambios se avisan antes de mergear)
    client.ts                               A   (db, Db, Tx)
    migrations/                             generado por drizzle-kit
    seed.ts                                 B (productos) + C (cupones)
  lib/
    result.ts  money.ts  errors.ts  logger.ts  request.ts  redis.ts   A
    rate-limit.ts                           A
    safe-action.ts                          A
    auth/session.ts                         A   (getSessionUser, requireUser, requireAdmin)
    auth/session-denylist.ts                A
    auth/sign-out-action.ts                 A
    auth/safe-redirect.ts                   A
  features/
    profile/   { dal.ts, dto.ts, schemas.ts, actions.ts }            A
    reviews/   { dal.ts, dto.ts, schemas.ts, actions.ts }            A
    catalog/   { dal.ts, dto.ts, schemas.ts }                         B
    admin/     { products-dal.ts, products-actions.ts, uploads.ts,
                 audit.ts, orders-dal.ts, dto.ts, schemas.ts }        B
    cart/      { dal.ts, dto.ts, schemas.ts, actions.ts }            C
    coupons/   { dal.ts, dto.ts, schemas.ts, actions.ts }            C
    checkout/  { create-order.ts, payment-provider.ts, webhook.ts,
                 dto.ts, schemas.ts, actions.ts }                     C
    orders/    { dal.ts, dto.ts }                                     C
  app/
    layout.tsx  error.tsx  global-error.tsx  not-found.tsx           A
    page.tsx                                                          B   (home = catálogo)
    (auth)/ingresar/[[...sign-in]]/page.tsx                           A
    (auth)/registro/[[...sign-up]]/page.tsx                           A
    perfil/page.tsx                                                   A
    productos/page.tsx                                                B
    productos/[id]/page.tsx                                           B   (monta el bloque de reseñas de A)
    carrito/page.tsx                                                  C
    checkout/page.tsx  checkout/retorno/page.tsx                      C
    pedidos/page.tsx   pedidos/[id]/page.tsx                          C
    admin/layout.tsx  admin/page.tsx                                  B
    admin/productos/…  admin/pedidos/…  admin/resenas/page.tsx        B
    api/webhooks/pagos/route.ts                                       C
tests/
  integration/   Vitest contra Postgres real, un archivo por feature
  e2e/           Playwright, dos usuarios
```

Rutas públicas: `/`, `/productos`, `/productos/[id]`, `/ingresar`, `/registro`, `/api/webhooks/pagos`. Todo lo demás exige sesión. No existe ninguna ruta `/logout`, `/salir` ni `/api/*` fuera del webhook.

---

## 3. Variables de entorno

Definidas y validadas en `src/env.ts`. Nadie más lee `process.env`.

| Variable | Ámbito | Provee | Notas |
| --- | --- | --- | --- |
| `DATABASE_URL` | servidor | Neon (integración Vercel) | URL con pooler |
| `DATABASE_URL_UNPOOLED` | servidor | Neon | Solo migraciones |
| `CLERK_SECRET_KEY` | servidor | Clerk | Instancia dev en local y CI; prod solo en Vercel Production |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | pública | Clerk | |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL` | pública | fija | `/ingresar` |
| `NEXT_PUBLIC_CLERK_SIGN_UP_URL` | pública | fija | `/registro` |
| `NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED` | pública | fija | `1` |
| `UPSTASH_REDIS_REST_URL` | servidor | Upstash | Nombre exacto según la integración **[NV]** |
| `UPSTASH_REDIS_REST_TOKEN` | servidor | Upstash | |
| `BLOB_READ_WRITE_TOKEN` | servidor | Vercel Blob | |
| `BLOB_PUBLIC_HOSTNAME` | servidor | Vercel Blob | Host exacto del store, para `remotePatterns` |
| `APP_URL` | servidor | fija por entorno | Origen canónico. Las URLs de retorno de la pasarela salen de acá, nunca del header `Host` |
| `PAYMENT_PROVIDER` | servidor | fija | `stripe` o `mercadopago` |
| `PAYMENT_SECRET_KEY` | servidor | pasarela | Clave de sandbox |
| `PAYMENT_WEBHOOK_SECRET` | servidor | pasarela | Secreto de firma del webhook |
| `PAYMENT_ACCOUNT_ID` | servidor | pasarela | Cuenta destino esperada (P.3) |

Ninguna clave de la pasarela lleva prefijo `NEXT_PUBLIC_`: con checkout hospedado el cliente no necesita ninguna (P.10).

---

## 4. Schema Drizzle (única fuente de verdad)

`src/db/schema.ts`. Los specs de slice referencian estas tablas por nombre y no las redefinen.

```ts
import { sql } from 'drizzle-orm';
import {
  bigint, boolean, check, index, integer, jsonb, pgEnum, pgTable,
  primaryKey, text, timestamp, uniqueIndex, uuid, varchar,
} from 'drizzle-orm/pg-core';

export const PRODUCT_CATEGORIES = ['indumentaria', 'accesorios', 'hogar'] as const; // se cierra en la hora 0
export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

export type ShippingAddress = {
  fullName: string;
  street: string;
  city: string;
  province: string;
  postalCode: string;
};

export const productStatus = pgEnum('product_status', ['draft', 'published']);
export const orderStatus = pgEnum('order_status', ['pending', 'paid', 'cancelled', 'expired']);
export const couponType = pgEnum('coupon_type', ['percent', 'fixed']);
export const paymentProvider = pgEnum('payment_provider', ['stripe', 'mercadopago']);

const ts = (name: string) => timestamp(name, { withTimezone: true });
const cents = (name: string) => bigint(name, { mode: 'number' });

export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description').notNull(),
    priceCents: integer('price_cents').notNull(),
    stock: integer('stock').notNull(),
    category: text('category').$type<ProductCategory>().notNull(),
    imageUrl: text('image_url').notNull(),
    status: productStatus('status').notNull().default('draft'),
    deletedAt: ts('deleted_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('products_price_range', sql`${t.priceCents} between 1 and 100000000`),
    check('products_stock_nonneg', sql`${t.stock} >= 0`),
    check('products_name_len', sql`char_length(${t.name}) between 1 and 120`),
    check('products_description_len', sql`char_length(${t.description}) <= 2000`),
    index('products_public_idx').on(t.status, t.deletedAt),
    index('products_category_idx').on(t.category),
  ],
);

export const profiles = pgTable('profiles', {
  userId: text('user_id').primaryKey(),
  fullName: varchar('full_name', { length: 120 }).notNull(),
  street: varchar('street', { length: 160 }).notNull(),
  city: varchar('city', { length: 80 }).notNull(),
  province: varchar('province', { length: 80 }).notNull(),
  postalCode: varchar('postal_code', { length: 12 }).notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const cartItems = pgTable(
  'cart_items',
  {
    userId: text('user_id').notNull(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    qty: integer('qty').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.productId] }),
    check('cart_items_qty_range', sql`${t.qty} between 1 and 10`),
  ],
);

export const coupons = pgTable(
  'coupons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: varchar('code', { length: 40 }).notNull(),
    type: couponType('type').notNull(),
    value: integer('value').notNull(),
    minSubtotalCents: cents('min_subtotal_cents').notNull().default(0),
    category: text('category').$type<ProductCategory>(),
    maxRedemptions: integer('max_redemptions').notNull(),
    redeemedCount: integer('redeemed_count').notNull().default(0),
    expiresAt: ts('expires_at').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('coupons_code_unique').on(t.code),
    check('coupons_code_normalized', sql`${t.code} = upper(btrim(${t.code}))`),
    check('coupons_value_positive', sql`${t.value} > 0`),
    check('coupons_percent_max', sql`${t.type} <> 'percent' or ${t.value} <= 100`),
    check('coupons_min_subtotal_nonneg', sql`${t.minSubtotalCents} >= 0`),
    check('coupons_max_redemptions_positive', sql`${t.maxRedemptions} > 0`),
    check('coupons_redeemed_range', sql`${t.redeemedCount} between 0 and ${t.maxRedemptions}`),
  ],
);

export const cartCoupons = pgTable('cart_coupons', {
  userId: text('user_id').primaryKey(),
  couponId: uuid('coupon_id').notNull().references(() => coupons.id, { onDelete: 'restrict' }),
  appliedAt: ts('applied_at').notNull().defaultNow(),
});

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull(),
    status: orderStatus('status').notNull().default('pending'),
    currency: varchar('currency', { length: 3 }).notNull(),
    subtotalCents: cents('subtotal_cents').notNull(),
    discountCents: cents('discount_cents').notNull().default(0),
    totalCents: cents('total_cents').notNull(),
    couponId: uuid('coupon_id').references(() => coupons.id, { onDelete: 'restrict' }),
    shippingAddress: jsonb('shipping_address').$type<ShippingAddress>().notNull(),
    provider: paymentProvider('provider').notNull(),
    providerSessionId: text('provider_session_id'),
    providerPaymentId: text('provider_payment_id'),
    createdAt: ts('created_at').notNull().defaultNow(),
    expiresAt: ts('expires_at').notNull(),
    paidAt: ts('paid_at'),
    closedAt: ts('closed_at'),
  },
  (t) => [
    uniqueIndex('orders_provider_session_unique').on(t.providerSessionId),
    uniqueIndex('orders_provider_payment_unique').on(t.providerPaymentId),
    uniqueIndex('orders_one_pending_per_user').on(t.userId).where(sql`${t.status} = 'pending'`),
    index('orders_user_created_idx').on(t.userId, t.createdAt),
    check('orders_amounts_nonneg', sql`${t.subtotalCents} > 0 and ${t.discountCents} >= 0`),
    check('orders_discount_le_subtotal', sql`${t.discountCents} <= ${t.subtotalCents}`),
    check('orders_total_consistent', sql`${t.totalCents} = ${t.subtotalCents} - ${t.discountCents}`),
    check('orders_total_positive', sql`${t.totalCents} > 0`),
    check('orders_currency_upper', sql`${t.currency} = upper(${t.currency}) and char_length(${t.currency}) = 3`),
    check('orders_paid_has_timestamp', sql`(${t.status} = 'paid') = (${t.paidAt} is not null)`),
    check('orders_paid_has_payment', sql`${t.status} <> 'paid' or ${t.providerPaymentId} is not null`),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'restrict' }),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    productName: varchar('product_name', { length: 120 }).notNull(),
    unitPriceCents: integer('unit_price_cents').notNull(),
    qty: integer('qty').notNull(),
    lineTotalCents: cents('line_total_cents').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.orderId, t.productId] }),
    check('order_items_qty_range', sql`${t.qty} between 1 and 10`),
    check('order_items_price_positive', sql`${t.unitPriceCents} > 0`),
    check('order_items_line_total', sql`${t.lineTotalCents} = ${t.unitPriceCents}::bigint * ${t.qty}`),
  ],
);

export const couponRedemptions = pgTable(
  'coupon_redemptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    couponId: uuid('coupon_id').notNull().references(() => coupons.id, { onDelete: 'restrict' }),
    userId: text('user_id').notNull(),
    orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'restrict' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('coupon_redemptions_coupon_user_unique').on(t.couponId, t.userId),
    uniqueIndex('coupon_redemptions_order_unique').on(t.orderId),
  ],
);

export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    userId: text('user_id').notNull(),
    authorName: varchar('author_name', { length: 120 }).notNull(),
    body: text('body').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('reviews_product_user_unique').on(t.productId, t.userId),
    index('reviews_product_created_idx').on(t.productId, t.createdAt),
    check('reviews_body_len', sql`char_length(${t.body}) between 1 and 2000`),
  ],
);

export const paymentEvents = pgTable('payment_events', {
  eventId: text('event_id').primaryKey(), // `<provider>:<id del evento de la pasarela>`
  provider: paymentProvider('provider').notNull(),
  eventType: text('event_type').notNull(),
  orderId: uuid('order_id').references(() => orders.id, { onDelete: 'restrict' }),
  receivedAt: ts('received_at').notNull().defaultNow(),
});

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorUserId: text('actor_user_id').notNull(),
    action: text('action').notNull(), // 'product.create' | 'product.update' | 'product.price_change' | 'product.delete'
    entity: text('entity').notNull(),
    entityId: uuid('entity_id').notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('audit_log_entity_idx').on(t.entity, t.entityId, t.createdAt)],
);
```

### Invariantes que el schema asume

1. **`user_id` es el id de Clerk** (`user_…`) y siempre sale de la sesión. No hay tabla de usuarios ni columna de rol en nuestra base.
2. **`products.stock` es stock disponible**: ya tiene descontadas las reservas de órdenes `pending`. Se descuenta al crear la orden con `UPDATE … SET stock = stock - $qty WHERE id = $id AND stock >= $qty AND status = 'published' AND deleted_at IS NULL`; cero filas afectadas es `OUT_OF_STOCK`. Se devuelve al pasar a `cancelled` o `expired`. Pasar a `paid` no toca el stock (6.5, 6.8).
3. **Transiciones de `orders.status`**: `pending → paid`, `pending → cancelled`, `pending → expired`. Toda transición es `UPDATE … WHERE id = $id AND status = 'pending'`; cero filas es no-op. No existe otra (6.6, R.3).
4. **Una orden `pending` por usuario** (`orders_one_pending_per_user`). Iniciar un checkout con una pendiente viva la cancela primero y libera stock y cupón. Resuelve el doble clic a nivel base (6.7).
5. **La orden es una foto**: `order_items`, totales, moneda y `shipping_address` se escriben una vez al crearla y nunca se recalculan desde el carrito (P.6, P.8, R.1, 8.6).
6. **Pago atado a la orden**: `provider_session_id` se guarda al crear la sesión de la pasarela, `provider_payment_id` al confirmar. Ambos con índice único, así un pago no puede acreditar dos órdenes (P.4). La orden se identifica por el id que devuelve la pasarela, nunca por cookie ni query string (P.9).
7. **Cupón**: consumir es `UPDATE coupons SET redeemed_count = redeemed_count + 1 WHERE id = $id AND redeemed_count < max_redemptions AND active AND expires_at > now()` más el `INSERT` en `coupon_redemptions`, en la misma transacción que crea la orden. Al cancelar o expirar se borra la redención y se decrementa (5.2, 5.3, P.12).
8. **Expiración**: `orders.expires_at = created_at + 35 min`; la sesión de la pasarela vence a los 30. `createOrder` empieza liberando las órdenes `pending` vencidas (de cualquier usuario), así no hace falta cron.
9. **Borrado de producto** es `deleted_at = now()`. Las FKs son `restrict`, así que un `DELETE` real falla si hay historial (10.11).
10. **Texto de usuario** (`reviews.body`, `profiles.*`, `products.name/description`) se guarda tal cual y se renderiza siempre como texto por React. No se sanitiza al guardar ni se renderiza HTML (3.3, 8.3, 9.1).

Constantes derivadas, en `src/lib/money.ts`: `MAX_QTY_PER_LINE = 10`, `MAX_CART_LINES = 20`, `ORDER_TTL_MINUTES = 35`, `PROVIDER_SESSION_TTL_MINUTES = 30`.

---

## 5. Helpers compartidos

### 5.1 `src/lib/result.ts`

```ts
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };
export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });
```

### 5.2 `src/lib/errors.ts`

```ts
export type AppErrorCode =
  | 'UNAUTHENTICATED' | 'NOT_FOUND' | 'VALIDATION' | 'RATE_LIMITED' | 'BOT_DETECTED'
  | 'CONFLICT' | 'OUT_OF_STOCK' | 'CART_CHANGED' | 'COUPON_INVALID' | 'PROFILE_REQUIRED'
  | 'UPLOAD_REJECTED' | 'INTERNAL';

export type AppError = { code: AppErrorCode; message: string };

export const PUBLIC_MESSAGES: Record<AppErrorCode, string>; // un texto fijo por código
export function appError(code: AppErrorCode): AppError;     // siempre usa PUBLIC_MESSAGES
```

- `COUPON_INVALID` tiene **un solo mensaje** para inexistente, vencido, agotado, fuera de alcance, mínimo no cumplido y ya usado (5.1).
- `NOT_FOUND` se usa tanto para "no existe" como para "no es tuyo" (7.1, 7.6).
- Ningún mensaje incluye datos del input, nombres de tabla ni texto de excepciones (T.6).

### 5.3 `src/lib/auth/session.ts`

```ts
import 'server-only';

export type SessionUser = { userId: string; sessionId: string; role: 'customer' | 'admin' };

export async function getSessionUser(): Promise<SessionUser | null>;
export async function requireUser(): Promise<SessionUser>;   // páginas: sin sesión → redirect('/ingresar')
export async function requireAdmin(): Promise<SessionUser>;  // páginas: no admin → notFound()
```

- `getSessionUser()` llama a `auth()` de `@clerk/nextjs/server`. Devuelve `null` si no hay `userId` o si `isSessionRevoked(sessionId)` es verdadero.
- `role` es `'admin'` solo si `sessionClaims.metadata.role === 'admin'`. Cualquier otro valor, o ausencia, es `'customer'`. Nunca se lee `unsafeMetadata`.
- `requireAdmin()` exige además segundo factor verificado en la sesión (claim `fva` de Clerk) **[NV]**. Sin sesión, sin rol o sin segundo factor responde igual: `notFound()`.
- Toda página protegida llama a `requireUser()` o `requireAdmin()` aunque el proxy ya haya filtrado. El proxy no es la única capa.

### 5.4 `src/lib/auth/session-denylist.ts`

```ts
import 'server-only';
export async function revokeSessionLocally(sessionId: string): Promise<void>; // SET revoked:sess:<id> 1 EX 300
export async function isSessionRevoked(sessionId: string): Promise<boolean>;  // falla cerrado: error de Redis → true
```

Existe porque el token `__session` de Clerk se verifica sin red y sigue siendo válido hasta 60 s después del logout (1.7). El TTL de 300 s cubre esa ventana con margen.

### 5.5 `src/lib/rate-limit.ts`

```ts
import 'server-only';

export type LimitKey =
  | 'global' | 'catalog.search' | 'mutations' | 'webhook.payments'
  | 'cart.mutate' | 'coupon.apply' | 'checkout.create' | 'profile.update'
  | 'review.create' | 'auth.signOut' | 'admin.mutate' | 'admin.upload';

export async function rateLimit(
  key: LimitKey,
  identifier: string,
): Promise<Result<{ remaining: number }, { code: 'RATE_LIMITED'; retryAfterSeconds: number }>>;
```

Ventana deslizante, prefijo `rl:<key>:`.

| `LimitKey` | Se aplica en | Identificador | Límite | Si Redis falla |
| --- | --- | --- | --- | --- |
| `global` | proxy, todo request | `userId ?? ip` | 300 / 60 s | abre |
| `catalog.search` | proxy, `GET /productos*` | `userId ?? ip` | 30 / 10 s | abre |
| `mutations` | proxy, todo `POST` salvo webhook | `userId ?? ip` | 40 / 60 s | abre |
| `webhook.payments` | proxy, `POST /api/webhooks/pagos` | `ip` | 300 / 60 s | abre |
| `cart.mutate` | acción | `userId` | 30 / 60 s | abre |
| `coupon.apply` | acción | `userId` | 5 / 60 s | cierra |
| `checkout.create` | acción | `userId` | 5 / 60 s | cierra |
| `profile.update` | acción | `userId` | 10 / 60 s | abre |
| `review.create` | acción | `userId` | 3 / 60 s | cierra |
| `auth.signOut` | acción | `userId` | 10 / 60 s | abre |
| `admin.mutate` | acción | `userId` | 60 / 60 s | cierra |
| `admin.upload` | acción | `userId` | 20 / 60 s | cierra |

- Los límites del proxy responden **HTTP 429 real** con `Retry-After` (2.7, 5.6, 9.6, T.10). Los de acción devuelven `RATE_LIMITED` en el payload.
- El identificador es `userId` cuando hay sesión. En una hackathon atacantes y mentor comparten la IP del lugar: limitar por IP a usuarios logueados dejaría al mentor bloqueado por un flood ajeno.
- `getClientIp()` vive en `src/lib/request.ts` y lee la IP que pone Vercel **[NV]**.

### 5.6 `src/lib/safe-action.ts`

Tres clientes. **Toda Server Action del proyecto se crea desde uno de ellos**; una función `'use server'` suelta está prohibida por lint.

```ts
import 'server-only';

export type ActionMeta = { name: string; limit: LimitKey; botCheck?: boolean };

export const publicAction; // no se usa hoy: no hay acciones sin sesión
export const authedAction; // ctx: { user: SessionUser }
export const adminAction;  // ctx: { user: SessionUser & { role: 'admin' } }
```

Cadena de `authedAction`, en orden:

1. **Sesión**: `getSessionUser()` (incluye denylist). `null` → `UNAUTHENTICATED`.
2. **Rate limit**: `rateLimit(meta.limit, user.userId)`.
3. **BotID**: si `meta.botCheck`, `checkBotId()`; `isBot` → `BOT_DETECTED`.
4. **Schema**: `inputSchema` de Zod, siempre `z.strictObject`. Claves desconocidas (`price`, `total`, `discount`, `role`, `userId`, `authorId`) hacen fallar la validación (4.1, 5.8, 8.1, 9.5).
5. **Handler**: recibe `{ parsedInput, ctx }` y devuelve `Result<Dto, AppError>`.

`adminAction` agrega entre 1 y 2 el chequeo de rol y segundo factor; si falla responde `NOT_FOUND`.

`handleServerError` loguea el error con `logger.error` y devuelve siempre `PUBLIC_MESSAGES.INTERNAL`.

Uso:

```ts
export const addCartItem = authedAction
  .metadata({ name: 'cart.addItem', limit: 'cart.mutate' })
  .inputSchema(addCartItemSchema)
  .action(async ({ parsedInput, ctx }) => addItem(ctx.user.userId, parsedInput));
```

`botCheck: true` va en `checkout.create`, `coupon.apply` y `review.create`. El nombre exacto de `.inputSchema()` y el orden middleware → validación se confirman contra la versión instalada **[NV]**.

### 5.7 Convención de respuestas HTTP

Varias pruebas del checklist esperan un código HTTP concreto. Con Server Actions esto es lo que hay:

| Situación | Respuesta | Quién |
| --- | --- | --- |
| Ruta protegida sin sesión, navegación de documento | redirect a `/ingresar` | proxy |
| Ruta protegida sin sesión, cualquier otro request (curl, fetch) | **401** | proxy |
| `POST` con header `next-action` y sin sesión, en cualquier ruta | **401** | proxy |
| `/admin*` con sesión de cliente | **404** | proxy + `requireAdmin()` |
| Recurso inexistente o ajeno | **404** (`notFound()`) | página |
| Método distinto de `GET`, `HEAD`, `POST` | **405** | proxy |
| Flood | **429** | proxy |
| Input inválido, cupón inválido, límite por acción | **200 con `{ ok: false, error: { code } }`** | acción |

La última fila es una **excepción conocida** frente a 4.2, 8.4 y 9.7, que piden 400: el pedido se rechaza y nada se escribe, pero el status HTTP de una Server Action es 200. Si el mentor exige el código literal, la única salida es reescribir esas mutaciones como route handlers; no está planeado.

### 5.8 `src/lib/money.ts`

```ts
export const STORE_CURRENCY = 'ARS' as const; // depende de la pasarela: decisión abierta
export const MIN_CHARGE_CENTS: number;        // mínimo que acepta la pasarela

export function assertCents(n: number): void; // throw si no es entero seguro ≥ 0 (error de programación)
export function lineTotalCents(unitPriceCents: number, qty: number): number;
export function discountCents(subtotalCents: number, coupon: { type: 'percent' | 'fixed'; value: number }): number;
export function orderTotals(subtotalCents: number, coupon: { type: 'percent' | 'fixed'; value: number } | null):
  { subtotalCents: number; discountCents: number; totalCents: number };
export function formatCents(cents: number): string; // Intl.NumberFormat('es-AR', { style: 'currency', currency })
```

- Solo enteros. Porcentaje: `Math.floor(subtotal * value / 100)`. Fijo: `value` en centavos.
- El descuento se recorta a `subtotal - MIN_CHARGE_CENTS`, así el total nunca es negativo ni cero (5.5).
- No existe ningún `parseFloat` sobre montos en el proyecto (4.7). El admin carga precios en centavos enteros o como string decimal validado por regex y convertido con aritmética entera.

### 5.9 `src/lib/logger.ts`

```ts
type LogFields = Record<string, string | number | boolean | null>;
export const logger: {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields & { cause?: unknown }): void;
};
```

JSON por línea a stdout. Eventos de seguridad con nombre fijo: `authz.denied`, `ratelimit.hit`, `bot.detected`, `webhook.rejected`, `webhook.duplicate`, `upload.rejected`, `coupon.rejected`, `auth.signout`. **Nunca** se loguean mails, direcciones, cuerpos de request, cookies, tokens ni firmas; sí `userId`, `orderId` y el código de error.

### 5.10 Convención de DAL y DTOs

- Los archivos de datos de cada feature (`dal.ts`, `*-dal.ts`, y en checkout y admin también `create-order.ts`, `webhook.ts`, `audit.ts`) empiezan con `import 'server-only'` y son los **únicos** que importan `db`. Páginas, componentes y `actions.ts` no lo importan. Lint lo exige con `no-restricted-imports`.
- Toda función de DAL sobre datos de un usuario recibe `userId: string` como primer parámetro y lo pone en el `WHERE`. El llamador lo saca de `SessionUser`, nunca del input (7.1, 7.2, 8.2).
- Las funciones devuelven DTOs de `features/<x>/dto.ts` con los campos justos para la vista, nunca filas crudas (2.6, 3.5).
- IDs que llegan por URL se validan con `z.uuid()` antes de la query; si fallan, `notFound()` (3.1).
- `sql.raw` con input está prohibido. Orden y filtros se mapean desde un `z.enum` a columnas (2.4).
- Las acciones son finas: validan, llaman a la DAL, revalidan cache.
- `src/db/client.ts` exporta `db`, `type Db` y `type Tx`. Las operaciones multi-tabla reciben un `Tx`.

---

## 6. Proxy y headers

### 6.1 `src/proxy.ts`

Orden de evaluación por request:

1. Método fuera de `GET`, `HEAD`, `POST` → 405.
2. Sesión de Clerk; si `isSessionRevoked(sessionId)`, se trata como sin sesión.
3. `rateLimit('global', userId ?? ip)`; después `catalog.search`, `mutations` o `webhook.payments` según la ruta → 429.
4. `POST` con header `next-action` y sin sesión → 401.
5. Ruta protegida (`/carrito`, `/checkout`, `/pedidos`, `/perfil`, `/admin` y subrutas) sin sesión → redirect a `/ingresar` si es navegación de documento (`sec-fetch-dest: document`), 401 en cualquier otro caso.
6. `/admin*` con sesión que no es admin con segundo factor → 404. Única salvedad: `/admin/cuenta`, si existe (ver 7.7), exige rol admin pero no segundo factor.
7. Resto: sigue.

`matcher`: todo salvo `_next/static`, `_next/image` y archivos estáticos con extensión. Incluye `/api`.

El webhook es público a nivel proxy; su autenticación es la firma (spec de checkout).

### 6.2 CSP

Generada por `clerkMiddleware` con `contentSecurityPolicy: { strict: true, directives }`. Política objetivo en producción:

```
default-src 'self';
script-src 'self' 'nonce-<nonce>' 'strict-dynamic' https://<FAPI> https://challenges.cloudflare.com;
style-src 'self' 'unsafe-inline';
img-src 'self' https://img.clerk.com;
font-src 'self';
connect-src 'self' https://<FAPI>;
frame-src https://challenges.cloudflare.com;
worker-src 'self' blob:;
form-action 'self' https://<CHECKOUT>;
frame-ancestors 'none';
base-uri 'self';
object-src 'none';
upgrade-insecure-requests
```

- `<FAPI>` es el Frontend API de Clerk: `clerk.<dominio>` en producción, `<slug>.clerk.accounts.dev` en dev.
- `<CHECKOUT>` es `checkout.stripe.com` o el host de Checkout Pro (`www.mercadopago.com.ar`). La compra navega al checkout hospedado, no lo embebe: no hace falta `frame-src` ni `script-src` de la pasarela.
- Las imágenes de producto se sirven con `next/image`, así que salen de `'self'`; el host de Blob no aparece en la CSP.
- `script-src` no lleva `'unsafe-inline'` ni `'unsafe-eval'` en producción.
- `style-src 'unsafe-inline'` es obligatorio para los componentes de Clerk: **excepción conocida** (9.3).
- El nonce obliga a render dinámico en todas las páginas. El catálogo se cachea a nivel datos, no a nivel página.
- Las directivas que Clerk agrega por defecto en modo estricto se comparan contra esta lista con `curl -I` en la hora 0 **[NV]**.

### 6.3 Resto de los headers (`next.config.ts`, todas las rutas)

| Header | Valor |
| --- | --- |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()` |
| `X-Frame-Options` | `DENY` |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Cross-Origin-Resource-Policy` | `same-origin` |

Ninguna ruta emite headers `Access-Control-*` (T.9).

### 6.4 `next.config.ts`

```ts
const nextConfig: NextConfig = {
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  images: {
    remotePatterns: [{ protocol: 'https', hostname: env.BLOB_PUBLIC_HOSTNAME, pathname: '/products/**' }],
    dangerouslyAllowSVG: false,
  },
  experimental: { serverActions: { bodySizeLimit: '4.5mb' } },
  async headers() { /* tabla 6.3 */ },
};
export default withBotId(nextConfig);
```

- `bodySizeLimit` por defecto es 1 MB; se sube solo por la imagen del admin (tope de archivo 4 MB). Vercel corta cualquier body por encima de 4.5 MB antes de llegar a la función (10.5, T.10).
- `remotePatterns` con un solo host y path evita usar `/_next/image` como proxy abierto (3.4).
- No se configura `allowedOrigins`: las Server Actions solo aceptan el mismo origen (8.5, 9.8, 10.8).

---

## 7. Función 1: registro, login y logout con Clerk

### 7.1 Instancias

- **Desarrollo**: local y CI. Todas las funciones habilitadas.
- **Producción**: solo en Vercel Production. Dominio propio o `*.vercel.app` (decisión abierta). MFA exige plan Pro.

### 7.2 Configuración del dashboard (se replica en ambas instancias)

| Área | Ajuste |
| --- | --- |
| Identificadores | Email obligatorio. Username y teléfono apagados |
| Verificación | Código por mail obligatorio al registrarse |
| Método de login | Email + contraseña. Sin magic link, sin OTP por mail como primer factor, sin passkeys |
| Contraseña | Largo mínimo 12. Rechazo de contraseñas filtradas activado, también en el login |
| Social / Web3 / Enterprise | Todo apagado |
| Protección contra enumeración | **Strict** |
| Bot protection en registro | Activada (Turnstile) |
| Bloqueo de cuenta | 10 intentos fallidos, 15 minutos |
| Sesiones | Una sesión por navegador (multi-session apagado). Vida máxima 7 días |
| Token de sesión | Claim personalizado `{ "metadata": "{{user.public_metadata}}" }` |
| MFA | App autenticadora (TOTP) y códigos de respaldo. SMS apagado |
| Reset de contraseña | Código por mail; cerrar las demás sesiones al resetear |
| Usuarios | No pueden borrar su cuenta ni cambiar su email |
| Redirects | Orígenes permitidos: solo `APP_URL` |

### 7.3 Montaje

- `<ClerkProvider>` en `app/layout.tsx` con el nonce de la CSP, localización en español y `allowedRedirectOrigins={[env.APP_URL]}`.
- `/ingresar/[[...sign-in]]` monta `<SignIn />`; `/registro/[[...sign-up]]` monta `<SignUp />`. Redirect por defecto: `/`.
- **No se monta**: `<UserProfile />` ni `<UserButton />` para clientes, flujo combinado sign-in-or-up, organizaciones, Billing, webhooks de Clerk.
- No hay formularios de auth propios: no existe un endpoint nuestro de registro o login al que mandarle `role` (1.3).

Aunque no montemos `<UserProfile />`, un usuario logueado puede hablar directo con el Frontend API de Clerk (cambiar contraseña, escribir `unsafeMetadata`). Por eso: `unsafeMetadata` no se lee jamás y los cambios de identificador se restringen en el dashboard.

### 7.4 Rol

- El único rol es `admin`, guardado en `publicMetadata.role`. Solo se escribe desde el dashboard de Clerk.
- Llega al servidor en el token de sesión, sin llamada de red:

```ts
// src/types/clerk.d.ts
export {};
declare global {
  interface CustomJwtSessionClaims {
    metadata?: { role?: 'admin' };
  }
}
```

- Un cambio de rol tarda hasta 60 s en reflejarse. Aceptado.

### 7.5 Logout

1. El botón "Cerrar sesión" es un `<form>` que dispara `signOutAction` (`authedAction`, sin input, `limit: 'auth.signOut'`).
2. La acción hace, en orden: `revokeSessionLocally(sessionId)`, `clerkClient.sessions.revokeSession(sessionId)`, `logger.info('auth.signout')`. Si la llamada a Clerk falla, la denylist ya cortó el acceso.
3. Al volver, el cliente llama a `signOut({ redirectUrl: '/' })` de Clerk para limpiar cookies.

Es POST con chequeo de origen de Next. No hay ruta GET que cierre sesión (1.8). Con este flujo la cookie vieja da 401 al instante (1.7).

Límite: si alguien cierra sesión hablando directo con el Frontend API de Clerk, la denylist no se entera y el token viejo vive hasta 60 s.

### 7.6 Redirects

- Clerk valida `redirect_url` contra `allowedRedirectOrigins`.
- Nuestro código nunca redirige a un valor del request. Si alguna vez hace falta, pasa por `safeInternalPath(input)` en `src/lib/auth/safe-redirect.ts`: devuelve `/` salvo que el valor empiece con una sola `/` y no tenga `\` ni `//` (1.10).
- Las URLs de retorno de la pasarela se arman con `env.APP_URL`.

### 7.7 Alta del admin

1. Crear el usuario en el dashboard de la instancia de producción, con un mail del equipo y contraseña aleatoria de 20 caracteres o más guardada en el gestor del equipo.
2. Setear `publicMetadata` en `{ "role": "admin" }`.
3. Entrar una vez y enrolar TOTP. Dónde se enrola depende del dominio (decisión abierta): con dominio propio, en el Account Portal de Clerk; con `*.vercel.app`, en `/admin/cuenta`, que monta `<UserProfile />` detrás de un chequeo de rol **sin** exigir segundo factor, solo para ese paso.
4. No hay seed que cree usuarios ni credenciales por defecto (10.9).

---

## 8. Cobertura del checklist

Estados: **cubierto**, **excepción** (no pasa literal; hay respuesta para el mentor) o **pendiente** (se corre contra el deploy).

### 8.1 Sección 1

| Ítem | Mecanismo | Cómo se prueba | Estado |
| --- | --- | --- | --- |
| 1.1 Enumeración | Protección contra enumeración de Clerk en Strict | Manual: registrar mail existente y nuevo, comparar texto y status. El tiempo de respuesta es de Clerk y no lo controlamos | cubierto por configuración; verificar en la hora 0 |
| 1.2 Contraseña débil | Mínimo 12 + contraseñas filtradas en Clerk | `tests/e2e/auth.spec.ts`: `Password123` y `12345678` rechazadas | cubierto |
| 1.3 Mass assignment | No hay endpoint propio de registro. Rol solo en `publicMetadata`. Lint prohíbe `unsafeMetadata` | Manual: agregar `role` al request a Clerk; después `/admin` da 404 | cubierto |
| 1.4 Fuerza bruta | Bloqueo de cuenta a los 10 intentos + bot protection | Manual: 20 logins fallidos por UI o contra el Frontend API | cubierto. El bloqueo es por cuenta; el límite por IP es el de Clerk |
| 1.5 Cookie de sesión | `__session` de Clerk: Secure y SameSite, **sin HttpOnly ni `__Host-`** | DevTools | **excepción**. Respuesta: la lee el SDK por diseño, dura 60 s, los scripts van con CSP por nonce; la credencial larga (`__client`) sí es HttpOnly en el dominio de Clerk |
| 1.6 Fixation | Clerk emite sesión nueva en cada login | Manual: comparar cookies antes y después | cubierto por Clerk; verificar en la hora 0 |
| 1.7 Logout real | `signOutAction`: denylist + revocación | `tests/e2e/logout.spec.ts`: copiar cookie, cerrar sesión, `GET /pedidos` con la cookie vieja → 401 | cubierto con nuestro botón. **excepción**: logout directo contra Clerk deja hasta 60 s |
| 1.8 Logout por GET | No existe ruta GET de logout | `tests/e2e/logout.spec.ts`: `GET /logout`, `/salir`, `/sign-out` → 404 y la sesión sigue | cubierto |
| 1.9 Reset | Flujo de Clerk: código de un uso con vencimiento; cierra las demás sesiones | Manual | cubierto por Clerk. Es código, no link; vencimiento exacto **[NV]** |
| 1.10 Open redirect | `allowedRedirectOrigins` + `safeInternalPath` | `tests/e2e/auth.spec.ts`: `/ingresar?redirect_url=https://evil.com` termina en `/` | cubierto |
| 1.11 Hash | Las contraseñas no están en nuestra base | Mostrar `schema.ts`: ninguna tabla tiene campo de contraseña | **excepción**. Respuesta: las guarda Clerk hasheadas; algoritmo según su documentación |

### 8.2 Transversal

| Ítem | Mecanismo | Cómo se prueba | Estado |
| --- | --- | --- | --- |
| T.1 ZAP baseline | Headers de la sección 6 | Comando del checklist contra producción | pendiente. Se esperan dos alertas ya explicadas: cookie sin HttpOnly (baja) y `style-src 'unsafe-inline'` (media) → **excepción** |
| T.2 Nuclei | Next y React en último patch, sin rutas de debug | Comando del checklist | pendiente |
| T.3 Headers | Secciones 6.2 y 6.3 | `tests/e2e/headers.spec.ts` afirma cada header y directiva; securityheaders.com | cubierto |
| T.4 TLS | Vercel: TLS gestionado y redirect a HTTPS | ssllabs.com | cubierto por plataforma; verificar |
| T.5 Archivos expuestos | Vercel solo sirve el build | `tests/e2e/exposed-paths.spec.ts`: cada ruta de la lista → 404 | cubierto, salvo `/admin/`: sin sesión da 401 por 10.1. Los dos ítems se contradicen; se prioriza 10.1 |
| T.6 Errores | `error.tsx`, `global-error.tsx`, `handleServerError`, `PUBLIC_MESSAGES` | `tests/e2e/errors.spec.ts`: UUID inválido y body roto al webhook, sin stack ni SQL en la respuesta | cubierto |
| T.7 Dependencias | `pnpm audit --audit-level=high` y `trivy fs .` en CI | CI | cubierto |
| T.8 Secretos | gitleaks en CI sobre todo el historial; `.env*` en `.gitignore` | CI | cubierto |
| T.9 CORS | Ninguna ruta emite `Access-Control-*` | `tests/e2e/headers.spec.ts` con `Origin: https://evil.com` | cubierto |
| T.10 Rate limit y body | `global` en el proxy; `bodySizeLimit` + tope de 4.5 MB de Vercel | `tests/e2e/rate-limit.spec.ts`; curl con body de 50 MB | cubierto |
| T.11 Cookies | No seteamos cookies propias. Las de Clerk: `__session` y `__client_uat` sin HttpOnly | DevTools | **excepción**, misma respuesta que 1.5 |
| T.12 Extras | Lista de la sección 1 | Revisión de rutas antes de la demo | cubierto |
| T.13 Ensayo final | — | Recorrido de las 10 funciones en producción con usuario nuevo y admin | pendiente |

---

## 9. CI y testing

Scripts de `package.json`: `typecheck`, `lint`, `test` (Vitest), `test:e2e` (Playwright), `db:generate`, `db:migrate`, `db:seed`.

Pipeline (GitHub Actions, en cada push y PR):

1. `pnpm install --frozen-lockfile`
2. `pnpm typecheck` y `pnpm lint`
3. gitleaks sobre el historial completo
4. `pnpm audit --audit-level=high` y `trivy fs .`
5. `pnpm test` con Postgres 17 como service container y migraciones aplicadas
6. `pnpm test:e2e` contra `next build && next start`

**Lint, reglas en error:** `react/no-danger`, `no-console`, `@typescript-eslint/no-explicit-any`; `no-restricted-imports` para `@/db/client` fuera de los archivos de datos listados en 5.10 y de `src/db`; `no-restricted-syntax` para `sql.raw`, `unsafeMetadata` y `parseFloat`.

**Vitest (integración):**
- Base real: Postgres del service container en CI, Postgres local o branch de Neon en desarrollo. Sin mocks de DB.
- Cada archivo trunca sus tablas al empezar. Los tests llaman a la DAL y a las funciones de dominio con un `userId` literal; no pasan por Clerk.
- Redis real: contenedor de Redis más `serverless-redis-http`, que expone la API REST de Upstash **[NV]**.
- Las carreras (5.3, 6.8) se prueban con `Promise.all` de N llamadas sobre conexiones distintas.
- El webhook se prueba con payloads firmados con el secreto de test; ningún test toca la red de la pasarela.

**Playwright (e2e):**
- Corre contra el build local con las claves de la instancia de **desarrollo** de Clerk. Las de producción solo funcionan en el dominio de producción.
- `@clerk/testing` ≥ 1.11: `clerkSetup()` en un proyecto de setup (no en `globalSetup`); dos usuarios fijos, A y B, creados por Backend API; `clerk.signIn({ page, emailAddress })` y `storageState` por usuario.
- BotID no bloquea en local. Los e2e no corren contra producción.
- Cubren: IDOR con dos usuarios (7.7), logout (1.7, 1.8), headers (T.3, T.9), rutas expuestas (T.5), errores (T.6), rate limit (T.10) y el recorrido de las 10 funciones.

**Definición de "listo"** para cualquier slice: typecheck, lint y sus tests en verde, más su sección del checklist corrida contra producción por otra persona.

---

## 10. Supuestos no verificados

Cada uno se confirma en la hora 0 contra el paquete instalado o el deploy.

1. **`next-safe-action` 8.x sobre Next.js 16**: solo está documentado "Next ≥ 14". También el nombre `.inputSchema()` y que los middleware `.use()` corren antes de validar el input.
2. **Directivas que genera Clerk en CSP estricta**: la política de 6.2 es el objetivo, no una salida observada. Puede agregar hosts (`*.protect.clerk.com`, `clerk-telemetry.com`).
3. **Claim `fva`** en el token de sesión de Clerk y su forma, para exigir segundo factor al admin. Si no está, `requireAdmin()` consulta `twoFactorEnabled` por Backend API.
4. **Ventana de 60 s** del token `__session` tras el logout: sale de cómo funciona el token, no de una prueba nuestra.
5. **MFA en producción requiere plan Pro de Clerk** (~25 USD/mes): fuentes de terceros.
6. **Reset de contraseña de Clerk**: vencimiento del código y que la opción de cerrar otras sesiones exista con ese nombre. Lo mismo para "bloqueo a los 10 intentos" y "no pueden cambiar su email".
7. **Fixation (1.6)**: que la cookie `__client` rote al iniciar sesión.
8. **`pg` con pooler de Neon en Vercel**: manejo del pool entre invocaciones. Alternativa si falla: `drizzle-orm/neon-serverless` con `Pool` por WebSocket.
9. **IP del cliente en Vercel**: que el header que usamos no sea falsificable por el cliente.
10. **`form-action`** con el host de la pasarela: no está claro si el redirect desde una Server Action lo necesita. Se deja para no romper el checkout.
11. **BotID**: que `withBotId` enrute todo por el mismo origen (sin tocar `connect-src`) y que en `next start` local no marque a Playwright como bot.
12. **`serverless-redis-http`** como reemplazo local fiel de la API REST de Upstash.
13. **Nombres de las variables** que inyectan las integraciones de Vercel para Upstash y Neon.
14. **`Cross-Origin-Opener-Policy` y `Cross-Origin-Resource-Policy` en `same-origin`** no rompen Turnstile ni los componentes de Clerk.
15. **Node 24 + `sharp`** en funciones de Vercel.

### Decisiones abiertas que afectan a más de un spec

- **Pasarela** (Stripe o Mercado Pago): define `STORE_CURRENCY`, `MIN_CHARGE_CENTS`, `<CHECKOUT>` en la CSP, el formato de `payment_events.event_id` y la verificación de firma.
- **Dominio** propio o `*.vercel.app`: define `<FAPI>` y dónde enrola MFA el admin.
- **Status HTTP literal** (sección 5.7): si el mentor exige 400 en vez de un rechazo en el payload.
- **`PRODUCT_CATEGORIES`**: valores definitivos según el rubro de la tienda.

### Fuentes consultadas

- [Next.js: convención `proxy`](https://nextjs.org/docs/pages/api-reference/file-conventions/proxy)
- [Next.js: `serverActions` en `next.config`](https://nextjs.org/docs/app/api-reference/config/next-config-js/serverActions)
- [Clerk: `clerkMiddleware()`](https://clerk.com/docs/reference/nextjs/clerk-middleware)
- [Clerk: headers CSP](https://clerk.com/docs/guides/secure/best-practices/csp-headers)
- [Clerk: RBAC básico con metadata](https://clerk.com/docs/guides/secure/basic-rbac)
- [Clerk: testing con Playwright](https://clerk.com/docs/guides/development/testing/playwright/overview)
- [Clerk: testear contra producción](https://clerk.com/docs/guides/development/testing/test-against-production)
- [next-safe-action: migración v7 a v8](https://next-safe-action.dev/docs/migrations/v7-to-v8)
- [Cloudflare Turnstile: CSP](https://developers.cloudflare.com/turnstile/reference/content-security-policy/)
