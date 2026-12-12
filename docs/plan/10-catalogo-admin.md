# 10 · Catálogo, detalle y admin

Spec del slice de la persona **B**: funciones 2 (catálogo con búsqueda o filtro), 3 (detalle de producto) y 10 (panel de administración). Usa el schema, los helpers y los clientes de acción de [`00-fundaciones.md`](./00-fundaciones.md) sin redefinirlos. Los ítems del checklist se citan por número según [`docs/security/checklist.md`](../security/checklist.md).

**[NV]** marca un supuesto no verificado (lista en la sección 9). Los cambios que este spec necesita del contrato están en la sección 8 y no se asumen aplicados.

---

## 1. Alcance y criterio de aceptación

| Función | Criterio del mentor | Cómo se demuestra |
| --- | --- | --- |
| 2. Catálogo | Al menos 10 productos y una búsqueda o filtro que devuelva resultados | `/productos` lista 12+ productos del seed; buscar por texto y filtrar por categoría devuelven resultados |
| 3. Detalle | Cada producto tiene su página con precio, stock e imagen | `/productos/[id]` muestra nombre, descripción, precio, stock disponible e imagen |
| 10. Admin | Un admin da de alta, edita y borra productos (con imagen), cambia precios y ve todos los pedidos; un cliente no puede entrar | `/admin/productos` (alta, edición, borrado, imagen, precio), `/admin/pedidos`; con sesión de cliente todo `/admin*` da 404 |

Fuera de alcance (son extras, T.12): ABM de cupones, moderación o borrado de reseñas, restaurar productos borrados, búsqueda dentro del admin, exportar pedidos, cambiar el estado de un pedido desde el admin (R.3: no hay atajo a `paid`), ver mails de clientes, JSON-LD, sitemap.

---

## 2. Rutas y pantallas

| Path | Tipo | Muestra | Entra |
| --- | --- | --- | --- |
| `/` | Server Component | Primeros 12 productos publicados (orden `recientes`) y el formulario de búsqueda, que hace `GET /productos`. **No lee `searchParams`** | Todos |
| `/productos` | Server Component | Grilla paginada con búsqueda, filtro por categoría y orden. Muestra el término buscado como texto | Todos |
| `/productos/[id]` | Server Component | Nombre, descripción, precio, stock, imagen, botón "Agregar al carrito" (componente de C) y bloque de reseñas (componente de A) | Todos |
| `/admin` | Server Component | Índice con links a productos, pedidos y reseñas | Admin con segundo factor |
| `/admin/productos` | Server Component | Tabla de productos no borrados, incluidos borradores, paginada | Admin |
| `/admin/productos/nuevo` | Server Component + formulario cliente | Alta con imagen | Admin |
| `/admin/productos/[id]` | Server Component + formularios cliente | Cuatro formularios separados: datos, precio, stock, borrar. Debajo, historial de `audit_log` de ese producto | Admin |
| `/admin/pedidos` | Server Component | Todos los pedidos de todos los usuarios, paginados, filtro por estado | Admin |
| `/admin/pedidos/[id]` | Server Component | Ítems, totales y dirección copiada del pedido. Solo lectura | Admin |
| `/admin/resenas` | Server Component | Todas las reseñas, solo lectura (9.2) | Admin |

Reglas de las pantallas:

- `app/admin/layout.tsx` **y cada `page.tsx` de `/admin`** llaman a `requireAdmin()` como primera línea. El layout solo no alcanza: no se re-ejecuta en cada navegación cliente.
- `params` y `searchParams` son `Promise` en Next 16; se resuelven y se validan antes de cualquier query.
- Los links a productos y a páginas de la grilla llevan `prefetch={false}`. El prefetch automático de 12 tarjetas por pantalla consumiría el límite `catalog.search` (30 / 10 s) de un usuario legítimo.
- Todo texto de usuario o de admin (nombre, descripción, dirección, reseña, término buscado) va como nodo de texto de React. Nunca en `dangerouslySetInnerHTML`, nunca como `href`, `src` o `style`. No se "linkifica" texto. La descripción respeta saltos de línea con CSS (`white-space: pre-line`).
- `generateMetadata` usa títulos fijos por ruta. No se pone `q` en `<title>`.
- Los formularios del admin son Client Components: sus chunks JS son públicos bajo `/_next/static` e incluyen los ids de las acciones. Se asume y por eso la autorización vive en `adminAction`, no en que la ruta sea difícil de encontrar.

---

## 3. DAL

Todos los archivos empiezan con `import 'server-only'`. Las lecturas devuelven DTO o `null`; un fallo inesperado de la base se propaga a `error.tsx`, que responde genérico (T.6). Las mutaciones envuelven la transacción en `try/catch` y devuelven `Result<Dto, AppError>`.

### 3.1 `src/features/catalog/dal.ts`

```ts
export function publicProduct(): SQL;                                             // status = 'published' AND deleted_at IS NULL
export async function listPublicProducts(query: CatalogQuery): Promise<CatalogPageDto>;
export async function getPublicProduct(id: string): Promise<ProductDetailDto | null>;
```

- `publicProduct()` es **la única** definición de "visible para el cliente". La usan todas las queries públicas de este spec, y C la importa para carrito y checkout (4.5).
- `listPublicProducts` hace dos queries con el mismo `where`: la página y el `count()`.

```ts
const where = and(
  publicProduct(),
  query.category ? eq(products.category, query.category) : undefined,
  query.q
    ? or(ilike(products.name, `%${escapeLike(query.q)}%`),
         ilike(products.description, `%${escapeLike(query.q)}%`))
    : undefined,
);
const rows = await db
  .select({ id: products.id, name: products.name, priceCents: products.priceCents,
            imageUrl: products.imageUrl, category: products.category, stock: products.stock })
  .from(products).where(where)
  .orderBy(...ORDER_BY[query.sort])
  .limit(PAGE_SIZE).offset((query.page - 1) * PAGE_SIZE);
```

- `getPublicProduct(id)` recibe un UUID ya validado: `where(and(eq(products.id, id), publicProduct()))`.

DTOs en `src/features/catalog/dto.ts`:

```ts
export type ProductCardDto = { id: string; name: string; priceCents: number; imageUrl: string;
                               category: ProductCategory; inStock: boolean };
export type CatalogPageDto = { items: ProductCardDto[]; page: number; totalPages: number; total: number };
export type ProductDetailDto = { id: string; name: string; description: string; priceCents: number;
                                 stock: number; imageUrl: string; category: ProductCategory };
```

**Nunca salen** hacia una vista pública: `status`, `deletedAt`, `createdAt`, `updatedAt`, ni ninguna fila de un producto en borrador o borrado. La grilla expone `inStock` y no el número; el detalle expone `stock` porque el criterio del mentor lo pide.

### 3.2 `src/features/admin/products-dal.ts`

Todas reciben `actor: AdminUser` como primer parámetro (ver cambio 8.1): el tipo deja constancia de que `requireAdmin()` o `adminAction` ya corrieron.

```ts
export async function listProductsForAdmin(actor: AdminUser, page: number): Promise<AdminProductPageDto>;
export async function getProductForAdmin(actor: AdminUser, id: string): Promise<AdminProductDto | null>;
export async function createProduct(actor: AdminUser, input: CreateProductInput): Promise<Result<{ id: string }, AppError>>;
export async function updateProduct(actor: AdminUser, input: UpdateProductInput): Promise<Result<{ id: string }, AppError>>;
export async function changeProductPrice(actor: AdminUser, input: { id: string; priceCents: number }): Promise<Result<{ id: string }, AppError>>;
export async function adjustProductStock(actor: AdminUser, input: { id: string; delta: number }): Promise<Result<{ id: string; stock: number }, AppError>>;
export async function softDeleteProduct(actor: AdminUser, id: string): Promise<Result<{ id: string }, AppError>>;
```

- Las lecturas del admin filtran `deleted_at IS NULL` y **no** filtran por `status`.
- Toda mutación es una transacción que: lee la fila con `SELECT … FOR UPDATE` (`WHERE id = $id AND deleted_at IS NULL`; sin fila → `NOT_FOUND`), aplica el `UPDATE` con `updated_at = now()`, y llama a `recordAudit(tx, …)`. No existe mutación de producto sin su fila de auditoría.
- `AdminProductDto` = `ProductDetailDto` + `status` + `updatedAt`.

### 3.3 `src/features/admin/audit.ts`

```ts
export async function recordAudit(tx: Tx, entry: {
  actorUserId: string;
  action: 'product.create' | 'product.update' | 'product.price_change' | 'product.delete';
  entityId: string;
  before: ProductAuditSnapshot | null;
  after: ProductAuditSnapshot | null;
}): Promise<void>;
export async function listAuditForProduct(actor: AdminUser, productId: string): Promise<AuditEntryDto[]>; // últimas 50
```

- `ProductAuditSnapshot = { name, priceCents, stock, category, status, imageUrl }`. Sin datos personales.
- `entity` es siempre `'product'`. `actorUserId` sale de `ctx.user.userId`, nunca del input.
- `audit_log` es solo-agregar: el código no tiene ninguna función que la actualice o borre.

### 3.4 `src/features/admin/orders-dal.ts`

```ts
export async function listAllOrders(actor: AdminUser, query: { page: number; status?: OrderStatus }): Promise<AdminOrderPageDto>;
export async function getOrderForAdmin(actor: AdminUser, id: string): Promise<AdminOrderDto | null>;
```

- `AdminOrderRowDto = { id, userId, status, totalCents, currency, createdAt, paidAt }`.
- `AdminOrderDto` agrega `subtotalCents`, `discountCents`, `shippingAddress` (la copia del pedido), `items: { productName, unitPriceCents, qty, lineTotalCents }[]` y `provider`.
- **Nunca salen**: `providerSessionId`, `providerPaymentId`. No se consulta a Clerk por mails ni nombres: el admin ve el `userId` y el `fullName` de la dirección copiada.
- Los ítems se leen de `order_items` sin join a `products`: un producto borrado no rompe la vista (10.11).
- Paginado fijo de 20, página entre 1 y 500, orden `created_at DESC`.

### 3.5 Dependencias con otros slices

- `/admin/resenas` necesita `listReviewsForAdmin(actor, page)` en `features/reviews/dal.ts` (persona A).
- `/productos/[id]` monta el bloque de reseñas de A y el botón de carrito de C como componentes; este spec solo les pasa `productId`.

---

## 4. Server Actions

Todas en `src/features/admin/products-actions.ts`, todas con `adminAction`. No hay acciones para el catálogo ni para el detalle: son solo lectura. Para cada una, lo que ve un atacante:

| Quién llama | Resultado |
| --- | --- |
| Sin sesión | 401 del proxy (`POST` con `next-action` sin sesión) |
| Sesión de cliente, o admin sin segundo factor | `adminAction` corta antes de validar el input. Hoy devuelve `NOT_FOUND` en el payload; con el cambio 8.2, HTTP 404 real |
| `PUT`, `PATCH`, `DELETE` | 405 del proxy |
| Otro origen | Next rechaza la acción por `Origin` distinto de `Host`; además la cookie no viaja en un POST cross-site |
| Campos de más (`id` en el alta, `priceCents` en la edición, `actorUserId`, `deletedAt`) | `z.strictObject` falla → `VALIDATION`, nada se escribe |

Schemas en `src/features/admin/schemas.ts`:

```ts
const NO_CONTROL = /^[^\u0000-\u001f\u007f]*$/;                       // nombre: una línea, sin \0
const NO_CONTROL_MULTILINE = /^[^\u0000-\u0009\u000b-\u001f\u007f]*$/; // descripción: permite \n

const name = z.string().trim().min(1).max(120).regex(NO_CONTROL);
const description = z.string().transform((s) => s.replace(/\r\n?/g, '\n')).pipe(
  z.string().trim().min(1).max(2000).regex(NO_CONTROL_MULTILINE));
const category = z.enum(PRODUCT_CATEGORIES);
const status = z.enum(['draft', 'published']);
const stock = z.number().int().min(0).max(100_000);

// "1234", "1234.5", "1234,50" → centavos, con aritmética entera (4.7)
const priceCents = z.string().regex(/^\d{1,7}([.,]\d{1,2})?$/).transform(decimalStringToCents)
  .pipe(z.number().int().min(1).max(100_000_000));

export const createProductSchema = z.strictObject({ name, description, price: priceCents, stock, category, status, imageId: z.uuid() });
export const updateProductSchema = z.strictObject({ id: z.uuid(), name, description, category, status, imageId: z.uuid().optional() });
export const changeProductPriceSchema = z.strictObject({ id: z.uuid(), price: priceCents });
export const adjustProductStockSchema = z.strictObject({ id: z.uuid(), delta: z.number().int().min(-100_000).max(100_000).refine((d) => d !== 0) });
export const deleteProductSchema = z.strictObject({ id: z.uuid() });
```

`decimalStringToCents` separa parte entera y decimal como strings y calcula `entero * 100 + decimales` con enteros. No hay `parseFloat`.

### 4.1 `uploadProductImageAction`

- Cliente: `adminAction` · límite: `admin.upload` · input: `FormData` con un único campo `file` **[NV]**.
- Pasos: el pipeline de 5.3. Devuelve `{ imageId, url }`.
- Errores: `UPLOAD_REJECTED` (un solo mensaje para cualquier causa), `RATE_LIMITED`, `INTERNAL`.
- Auditoría: no. Loguea `upload.rejected` con el motivo interno y el tamaño, sin nombre de archivo.

### 4.2 `createProductAction`

- Cliente: `adminAction` · límite: `admin.mutate` · schema: `createProductSchema`.
- Pasos:
  1. `resolveProductImage(imageId)`: arma el pathname `products/<imageId>.webp` y confirma con `head()` de Blob que existe. Si no → `VALIDATION`.
  2. Transacción: `INSERT` en `products` con `imageUrl` derivada en el servidor; `recordAudit` con `product.create`, `before: null`.
  3. Invalida el tag `catalog`.
- Devuelve `{ id }`. El cliente navega a `/admin/productos/<id>`.
- **El cliente nunca manda una URL de imagen**, solo un UUID. Así no hay forma de guardar un host ajeno o un esquema `javascript:` en `image_url`.

### 4.3 `updateProductAction`

- `adminAction` · `admin.mutate` · `updateProductSchema`.
- No toca precio ni stock. Si viene `imageId`, repite el paso 1 de 4.2.
- Transacción con `FOR UPDATE`; auditoría `product.update` con `before` y `after`. Invalida `catalog`.
- Errores: `NOT_FOUND` (no existe o está borrado), `VALIDATION`.
- La imagen anterior queda en Blob. No se borra.

### 4.4 `changeProductPriceAction`

- `adminAction` · `admin.mutate` · `changeProductPriceSchema`.
- Transacción con `FOR UPDATE`; `UPDATE products SET price_cents = $new`; auditoría `product.price_change` con el precio anterior y el nuevo (10.10). Invalida `catalog`.
- Efecto: el carrito recalcula con el precio nuevo en la próxima lectura (4.6). Las órdenes ya creadas conservan el precio copiado.

### 4.5 `adjustProductStockAction`

- `adminAction` · `admin.mutate` · `adjustProductStockSchema`.
- `UPDATE products SET stock = stock + $delta, updated_at = now() WHERE id = $id AND deleted_at IS NULL AND stock + $delta >= 0 RETURNING stock`. Cero filas → `CONFLICT`.
- Auditoría `product.update` con el stock anterior y el nuevo.
- Es un delta y no un valor absoluto a propósito: `products.stock` ya tiene descontadas las reservas de órdenes `pending`, y un valor absoluto enviado desde un formulario viejo pisaría una reserva concurrente y terminaría inflando el stock cuando esa orden expire.

### 4.6 `deleteProductAction`

- `adminAction` · `admin.mutate` · `deleteProductSchema`.
- `UPDATE products SET deleted_at = now(), status = 'draft', updated_at = now() WHERE id = $id AND deleted_at IS NULL`. Cero filas → `NOT_FOUND`.
- Auditoría `product.delete` con `after: null`. Invalida `catalog`.
- Nunca se ejecuta un `DELETE` sobre `products`.

---

## 5. Lo delicado

### 5.1 Parseo de la query del catálogo

`src/features/catalog/schemas.ts`. Es el único schema del proyecto que usa `z.object` no estricto: en una página, los parámetros desconocidos (`limit`, `sort`, `user_id`, `utm_*`) se ignoran en vez de romper la navegación. Cada parámetro inválido cae a su valor por defecto; ninguno llega a la query.

```ts
export const SORTS = ['recientes', 'precio_asc', 'precio_desc', 'nombre'] as const;
export const PAGE_SIZE = 12;   // constante: no existe parámetro de tamaño de página (2.5)
export const MAX_PAGE = 50;
export const MAX_Q = 64;

// ?q=a&q=b llega como array: se trata como ausente (parameter pollution)
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

const cleanQuery = (v: string) =>
  Array.from(v.normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, ' ').trim()).slice(0, MAX_Q).join('');

export const catalogQuerySchema = z.object({
  q: z.string().transform(cleanQuery).pipe(z.string().min(1)).optional().catch(undefined),
  categoria: z.enum(PRODUCT_CATEGORIES).optional().catch(undefined),
  orden: z.enum(SORTS).catch('recientes'),
  pagina: z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.number().int().min(1).max(MAX_PAGE)).catch(1),
});

export function parseCatalogQuery(sp: Record<string, string | string[] | undefined>): CatalogQuery {
  const r = catalogQuerySchema.parse({ q: one(sp.q), categoria: one(sp.categoria), orden: one(sp.orden), pagina: one(sp.pagina) });
  return { q: r.q, category: r.categoria, sort: r.orden, page: r.pagina };
}

const ORDER_BY = {
  recientes:   [desc(products.createdAt), desc(products.id)],
  precio_asc:  [asc(products.priceCents), asc(products.id)],
  precio_desc: [desc(products.priceCents), asc(products.id)],
  nombre:      [asc(products.name), asc(products.id)],
} satisfies Record<(typeof SORTS)[number], SQL[]>;

export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
```

Por qué cada pieza:

- **`\0` y caracteres de control** se reemplazan antes de la query. Postgres rechaza `\0` en `text`, y `?q=%00` tumbaría la página con un 500.
- **`escapeLike`**: sin esto, `q=%` o `q=_` dejan de ser texto y pasan a ser comodines. El valor viaja siempre como parámetro de Drizzle.
- **Orden**: el `enum` se mapea a columnas fijas; el string del cliente nunca toca el SQL (2.4). El desempate por `id` hace estable el paginado.
- **Página fuera de rango** (`?pagina=40` con 2 páginas reales): lista vacía con "Sin resultados", HTTP 200.

### 5.2 Validación del id del detalle

```ts
const parsed = z.uuid().safeParse((await params).id);
if (!parsed.success) notFound();
const product = await getPublicProduct(parsed.data);
if (!product) notFound();
```

`/productos/abc`, `/productos/-1`, `/productos/1' OR 1=1`, un UUID inexistente, un borrador y un producto borrado devuelven **el mismo 404** (3.1, 3.2). El admin tampoco ve borradores por la URL pública: los revisa en `/admin/productos/[id]`.

### 5.3 Pipeline de subida de imagen

`src/features/admin/uploads.ts`, en dos funciones para poder testear la primera sin red:

```ts
export async function processImage(input: Buffer): Promise<Result<{ bytes: Buffer }, { reason: UploadRejection }>>;
export async function storeProductImage(bytes: Buffer): Promise<Result<{ imageId: string; url: string }, AppError>>;
export async function resolveProductImage(imageId: string): Promise<Result<{ url: string }, AppError>>;
```

```ts
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_INPUT_PIXELS = 24_000_000;

// 1. Tamaño. Antes de leer nada más.
if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) return reject('size');
const input = Buffer.from(await file.arrayBuffer());

// 2. Magic bytes. file.name y file.type NO se leen en ningún punto del pipeline.
const detected = await fileTypeFromBuffer(input);
if (!detected || !ALLOWED.has(detected.mime)) return reject('type');

// 3. Decodificar y re-encodear. Lo que se guarda son píxeles nuevos en un contenedor nuevo.
try {
  const image = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', animated: false });
  const meta = await image.metadata();
  if (!meta.width || !meta.height || meta.width < 200 || meta.height < 200) return reject('dimensions');
  const bytes = await image
    .rotate()                                             // aplica la orientación EXIF antes de descartarla
    .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82 })
    .timeout({ seconds: 10 })
    .toBuffer();                                          // sin withMetadata(): EXIF, GPS e ICC no sobreviven
  return ok({ bytes });
} catch { return reject('decode'); }

// 4. Nombre y destino (storeProductImage)
const imageId = crypto.randomUUID();
const blob = await put(`products/${imageId}.webp`, bytes, {
  access: 'public', contentType: 'image/webp', addRandomSuffix: false, allowOverwrite: false,
  token: env.BLOB_READ_WRITE_TOKEN,
});
```

Qué pasa con cada archivo de 10.5:

| Archivo | Dónde muere |
| --- | --- |
| `shell.php` | Paso 2: `file-type` no reconoce una imagen |
| `a.jpg.php` con contenido PHP | Paso 2 |
| `a.jpg.php` con un JPEG real y PHP pegado al final | Pasa, porque es una imagen real. Se guarda como `<uuid>.webp` re-encodeado: el PHP no llega al archivo final y la extensión original no existe en ningún lado |
| SVG con `<script>` | Paso 2: SVG es texto y no está en la allowlist |
| `.html` renombrado a `.png` | Paso 2: la extensión no se mira |
| 50 MB | Vercel corta el body por encima de 4.5 MB antes de la función (413); en local lo corta `bodySizeLimit`; si llegara, paso 1 |
| PNG "bomba" (pocos KB, 30.000 × 30.000 px) | Paso 3: `limitInputPixels` |
| GIF, AVIF, TIFF, HEIC | Paso 2 |

- **El archivo original se descarta**: vive solo en memoria durante la invocación. No se escribe a disco ni a Blob.
- **Path traversal (10.6)**: el nombre que manda el cliente no participa. El pathname es `products/` + un UUID generado en el servidor + `.webp`.
- **Ejecución (10.7)**: Blob es un bucket fuera de la app, sin runtime. El objeto se sirve con `Content-Type: image/webp`.
- **Huérfanos**: una imagen subida y nunca asociada a un producto queda en Blob. Es una imagen válida, solo la puede subir el admin y el límite es 20 por minuto. Se acepta.
- `resolveProductImage(imageId)` no confía en que el UUID exista: hace `head()` sobre `products/<imageId>.webp` y arma la URL con `env.BLOB_PUBLIC_HOSTNAME`.

En la página, la imagen se sirve con `next/image`, o sea desde `/_next/image` en nuestro dominio (3.4). `remotePatterns` solo admite el host de Blob con path `/products/**`.

### 5.4 Soft delete y sus efectos

| Lugar | Qué pasa al borrar un producto |
| --- | --- |
| Catálogo y detalle | Desaparece: `publicProduct()` lo excluye. La URL del detalle da 404 |
| Admin | Sale de `/admin/productos`. Sus filas de `audit_log` quedan |
| Carrito (C) | La fila de `cart_items` **no se toca**. El carrito de C lo detecta con `publicProduct()`, avisa y lo saca (4.5). Si B borrara las filas, C no podría avisar |
| Órdenes `pending` que lo incluyen | Siguen válidas: se creó antes del borrado y tiene su stock reservado. Si expira, el stock vuelve a un producto borrado, sin efecto visible |
| Pedidos históricos | `order_items` tiene nombre y precio copiados. "Mis pedidos" y `/admin/pedidos/[id]` no hacen join a `products` (10.11) |
| Reseñas | Quedan en la base; no se ven porque la ficha da 404 |
| Base | Las FKs `restrict` hacen fallar cualquier `DELETE` real con historial |

Pasar un producto a `draft` desde la edición tiene el mismo efecto sobre catálogo y carrito, sin `deleted_at`.

### 5.5 Cache del catálogo

El nonce de la CSP obliga a render dinámico, así que se cachean datos, no páginas.

- Se cachea **solo** `listPublicProducts` cuando `q` está vacío, con `unstable_cache` **[NV]**, tag `catalog`, `revalidate: 60`. Las claves posibles están acotadas: categorías × órdenes × 50 páginas.
- Las búsquedas con `q` y `getPublicProduct` **no se cachean**. Con texto libre o UUIDs al azar un atacante generaría claves sin límite; y el stock del detalle tiene que ser el real.
- Invalidan el tag: `createProductAction`, `updateProductAction`, `changeProductPriceAction`, `adjustProductStockAction`, `deleteProductAction`.
- `inStock` en la grilla puede atrasar hasta 60 s respecto de una compra. El detalle y el checkout usan el valor real.
- Si el cache da problemas con Next 16, se saca entero: el rate limit de `catalog.search` ya cubre 2.7 y la query es una lectura indexada sobre decenas de filas.

### 5.6 Seed de productos

Parte de B en `src/db/seed.ts`. Se corre a mano con `pnpm db:seed`; nunca en el build.

- 12 productos o más, repartidos en las categorías de `PRODUCT_CATEGORIES`, con ids UUID fijos y `onConflictDoNothing`: correrlo dos veces no duplica.
- Casos que el seed deja listos para el recorrido: uno en `draft` (3.2), uno con `stock = 1` (6.8), uno con `stock = 0`.
- Las imágenes salen de `seed-assets/` en el repo (propias o de dominio público, nunca hotlink) y pasan por `processImage` + Blob, igual que una subida del admin.
- No crea usuarios ni credenciales (10.9). No carga payloads de XSS: esos los crean los tests.

### 5.7 Alta del admin

Los pasos son los de `00-fundaciones.md` sección 7.7 y los ejecuta B en la fase 0. Verificación al terminar:

1. Con el admin y segundo factor: `/admin` carga.
2. Con un cliente recién creado: `/admin`, `/admin/productos` y `/admin/pedidos` dan 404.
3. `admin@…/admin` y `admin@…/password` no entran: no existe ese usuario y Clerk exige 12 caracteres.

---

## 6. Cobertura del checklist

Estados: **cubierto**, **excepción** (no pasa literal; hay respuesta) o **pendiente** (se corre contra el deploy).

### Sección 2

| Ítem | Mecanismo | Prueba | Estado |
| --- | --- | --- | --- |
| 2.1 SQL injection | `ilike` de Drizzle con valor parametrizado y `escapeLike`; `sql.raw` prohibido por lint | `tests/integration/catalog.test.ts`: los tres payloads devuelven lista vacía sin tirar. `tests/e2e/catalog.spec.ts`: la página responde 200 con "Sin resultados" | cubierto |
| 2.2 sqlmap | Ídem | `sqlmap -u "https://<sitio>/productos?q=a" --batch --level=3 --delay=1`. Sin `--delay` el proxy responde 429 | pendiente |
| 2.3 XSS reflejado | `q` se muestra como nodo de texto; CSP con nonce en scripts | `tests/e2e/catalog.spec.ts`: con los dos payloads no se dispara ningún `dialog` y el texto aparece literal | cubierto |
| 2.4 Orden y filtros | `orden` y `categoria` son `z.enum` mapeados a columnas; valor inválido cae al default. El parámetro `sort` no existe | `tests/integration/catalog.test.ts`: `parseCatalogQuery` con `price;DROP TABLE` y `cualquiercosa` | cubierto |
| 2.5 Paginación | `PAGE_SIZE` constante; `pagina` entre 1 y 50 o cae a 1. No existe `limit` | `tests/integration/catalog.test.ts`; `curl "https://<sitio>/productos?limit=100000&pagina=-1"` devuelve 12 productos | cubierto |
| 2.6 Campos internos | No existe `/api/products`. Lo que viaja es el payload RSC, armado solo con DTOs | `tests/e2e/catalog.spec.ts`: `GET /productos` con header `RSC: 1` no contiene `status`, `deletedAt`, `createdAt` ni el nombre del producto en borrador | cubierto. `/api/products` da 404 |
| 2.7 Rate limit | `catalog.search` en el proxy: 30 / 10 s → 429 con `Retry-After` | `for i in $(seq 1 100); do curl -s -o /dev/null -w "%{http_code}\n" "https://<sitio>/productos?q=a$i"; done \| sort \| uniq -c` | cubierto |

### Sección 3

| Ítem | Mecanismo | Prueba | Estado |
| --- | --- | --- | --- |
| 3.1 ID inválido | `z.uuid()` antes de la query → `notFound()` | `tests/e2e/catalog.spec.ts`: `/productos/abc`, `/productos/-1`, `/productos/1' OR 1=1` → 404 sin stack | cubierto |
| 3.2 No publicado | `publicProduct()` en `getPublicProduct` | `tests/integration/catalog.test.ts`: borrador y borrado devuelven `null`. e2e: el borrador del seed da 404 | cubierto |
| 3.3 XSS en nombre o descripción | Texto de React; sin `dangerouslySetInnerHTML` (lint `react/no-danger`) | `tests/e2e/catalog.spec.ts`: producto con `<img src=x onerror=alert(1)>` en nombre y descripción, sin `dialog` en grilla ni en ficha | cubierto |
| 3.4 Imágenes | `next/image` desde nuestro dominio; `remotePatterns` con un host y `/products/**`; el pathname lo genera el servidor | `curl -i "https://<sitio>/_next/image?url=..%2F..%2Fetc%2Fpasswd&w=640&q=75"` y `…?url=https%3A%2F%2Fevil.com%2Fa.png&w=640&q=75` → 400 | cubierto **[NV]** |
| 3.5 Respuesta de la API | `ProductDetailDto` | `tests/e2e/catalog.spec.ts`: payload RSC del detalle sin campos internos | cubierto |

### Sección 10

| Ítem | Mecanismo | Prueba | Estado |
| --- | --- | --- | --- |
| 10.1 Sin sesión | Proxy: `/admin*` sin sesión → 401 fuera de navegación de documento | `curl -i https://<sitio>/admin` → 401. `tests/e2e/admin-access.spec.ts` | cubierto para `/admin`. `/api/admin/*` no existe y hoy da 404: **excepción** hasta aplicar el cambio 8.3 |
| 10.2 Cliente común | Tres capas: proxy (404), `requireAdmin()` en layout y página (404), `adminAction` en cada acción | `tests/e2e/admin-access.spec.ts`: con el usuario A, cada ruta de `/admin` → 404. Manual: copiar el `next-action` de una acción del admin y repetirla con la cookie de un cliente; no se escribe nada | cubierto en rutas. En acciones, el rechazo es 200 con `NOT_FOUND` en el payload: **excepción** hasta aplicar el cambio 8.2 |
| 10.3 Métodos | Proxy: `PUT`, `PATCH`, `DELETE` → 405; `GET` y `POST` pasan por el chequeo de rol | `tests/e2e/admin-access.spec.ts`: los cinco métodos sobre `/admin/productos` con sesión de cliente; ninguno devuelve 2xx | cubierto |
| 10.4 Escalada | No hay columna de rol en nuestra base; el schema de perfil (spec de A) es estricto; el rol solo vive en `publicMetadata` | `tests/e2e/admin-access.spec.ts`: después del intento desde el perfil, `/admin` sigue en 404 | cubierto (depende del spec de A) |
| 10.5 Subida de archivos | Pipeline de 5.3 | `tests/integration/uploads.test.ts` con un fixture por caso. El de 50 MB, manual contra el deploy | cubierto |
| 10.6 Path traversal | El nombre del cliente no se usa; pathname = `products/<uuid>.webp` | `tests/integration/uploads.test.ts`: el resultado no depende del nombre | cubierto |
| 10.7 Ejecución | Bucket de Blob, `Content-Type: image/webp`, sin runtime | `curl -I <url de una imagen>` | cubierto **[NV]** los headers exactos de Blob |
| 10.8 CSRF | Chequeo de `Origin` de las Server Actions; la cookie de sesión no viaja en un POST cross-site | Manual: página en otro origen con un `<form method="post">` auto-enviado a `/admin/productos/<id>`; el precio no cambia | cubierto **[NV]** |
| 10.9 Credenciales | Sin seed de usuarios; admin creado a mano; mínimo 12 caracteres | Manual: los tres intentos fallan | cubierto |
| 10.10 MFA y auditoría | `requireAdmin()` exige segundo factor; `recordAudit` en la misma transacción que el cambio | `tests/integration/admin-products.test.ts`: un cambio de precio deja una fila con actor, precio anterior, nuevo y fecha. Manual: login con TOTP y ver el historial en `/admin/productos/[id]` | cubierto; MFA depende del plan Pro de Clerk |
| 10.11 Borrado | Soft delete; FKs `restrict`; pedidos sin join a `products` | `tests/integration/admin-products.test.ts`: borrar un producto con `order_items` funciona y `getOrderForAdmin` lo sigue mostrando; un `DELETE` real falla | cubierto |

---

## 7. Tests automáticos

Integración (Vitest, Postgres real, `actor` y `userId` literales):

- `tests/integration/catalog.test.ts`
  - `parseCatalogQuery`: valores válidos; `orden` inválido; `pagina` en `-1`, `0`, `1.5`, `abc`, `999`; `q` de 500 caracteres queda en 64; `q` con `\0`; parámetros repetidos como array; parámetros desconocidos ignorados.
  - `listPublicProducts`: no devuelve borradores ni borrados; payloads de 2.1 devuelven vacío; `q=%` y `q=_` no devuelven todo; filtro por categoría; cada orden; página fuera de rango vacía.
  - `getPublicProduct`: publicado sí; borrador, borrado e inexistente `null`.
- `tests/integration/admin-products.test.ts`
  - Alta, edición, cambio de precio, ajuste de stock y borrado dejan cada uno su fila en `audit_log` con el actor.
  - `adjustProductStock` con delta que dejaría stock negativo → `CONFLICT`, sin cambios.
  - Dos `adjustProductStock` concurrentes suman ambos (sin actualización perdida).
  - Mutar un producto borrado → `NOT_FOUND`.
  - Borrar un producto con `order_items`: funciona; `DELETE` real falla por FK.
  - Los schemas rechazan campos de más, `price` con tres decimales, negativo, `1e5` y `abc`; `decimalStringToCents('0.1') + decimalStringToCents('0.2') === 30`.
- `tests/integration/admin-orders.test.ts`
  - `listAllOrders` devuelve pedidos de dos usuarios distintos; el DTO no trae `providerSessionId` ni `providerPaymentId`.
  - `getOrderForAdmin` de un pedido con producto borrado devuelve los ítems copiados.
- `tests/integration/uploads.test.ts`
  - `processImage` con fixtures: JPEG, PNG y WebP válidos pasan y salen como WebP sin EXIF; PHP, SVG, HTML renombrado, GIF, PNG bomba y archivo vacío se rechazan; JPEG con PHP pegado sale sin la cadena `<?php`; imagen de 100 × 100 se rechaza.

E2E (Playwright, build local, instancia dev de Clerk):

- `tests/e2e/catalog.spec.ts`: búsqueda y filtro devuelven resultados; XSS reflejado y almacenado; ids inválidos; payload RSC sin campos internos.
- `tests/e2e/admin-access.spec.ts`: sin sesión; con cliente; los cinco métodos; `/api/admin/x`.
- `tests/e2e/admin-products.spec.ts`: recorrido del admin (alta con imagen, edición, precio, borrado, ver pedidos). Depende de poder iniciar sesión con segundo factor en tests **[NV]**; si no se puede, este archivo se reemplaza por el recorrido manual del ensayo final (T.13).

---

## 8. Cambios pedidos al contrato

1. **`AdminUser`**: exportar `type AdminUser = SessionUser & { role: 'admin' }` desde `src/lib/auth/session.ts` y que `requireAdmin()` lo devuelva. Lo usa toda la DAL del admin.
2. **`adminAction` con 404 real**: cuando falla el chequeo de rol o de segundo factor, llamar a `notFound()` en vez de devolver `NOT_FOUND` en el payload, para que 10.2 pase literal también en acciones **[NV]**.
3. **Proxy, `/api/admin*`**: tratarlo igual que `/admin*` (401 sin sesión, 404 con cliente) aunque no exista ninguna ruta ahí, para 10.1 literal.
4. **Proxy, `catalog.search`**: aplicarlo solo al path exacto `/productos`. Hoy cubre `/productos*`, así que las fichas y el prefetch gastan el límite de búsqueda.
5. **`next.config.ts`, `images`**: agregar `formats: ['image/webp']`, `qualities: [75]`, `deviceSizes: [640, 1080]`, `imageSizes: [256, 384]`. `/_next/image` queda fuera del matcher del proxy (sin rate limit), así que hay que acotar cuántas variantes puede pedir un atacante por imagen.
6. **Schema, `products`**: agregar `check('products_image_url_shape', sql\`${t.imageUrl} ~ '^https://[a-z0-9.-]+/products/[0-9a-f-]{36}\\.webp$'\`)`. Defensa en profundidad contra una URL arbitraria en `image_url`.
7. **`features/reviews/dal.ts`** (persona A): exportar `listReviewsForAdmin(actor: AdminUser, page: number)` para `/admin/resenas`.
8. **Para C**: carrito y `createOrder` usan `publicProduct()` de `features/catalog/dal.ts`; el detalle de pedido no hace join a `products`.
9. **Para A y C**: cualquier texto libre que llegue a Postgres tiene que rechazar `\0` en el schema Zod. Sin eso, un byte nulo en una reseña o una dirección produce un 500.

---

## 9. Supuestos no verificados

1. `notFound()` dentro de una Server Action responde HTTP 404, y `next-safe-action` lo deja pasar sin convertirlo en error de servidor.
2. `unstable_cache` y la invalidación por tag en Next 16 (`revalidateTag` cambió de firma y existe `updateTag` para acciones).
3. Cómo recibe `next-safe-action` 8 un `FormData` con un `File` y cómo se valida que no traiga campos de más.
4. Vercel Blob: opciones `addRandomSuffix: false` y `allowOverwrite: false` de `put()`, `head()` por pathname, formato de la URL pública y headers con los que sirve el objeto (`Content-Type`, `nosniff`).
5. `sharp`: nombres exactos de `limitInputPixels`, `failOn`, `animated` y `.timeout()`; y que 24 MP entren en la memoria de la función de Vercel.
6. `file-type`: `fileTypeFromBuffer` y que SVG devuelva `undefined`.
7. `/_next/image` responde 400 ante un `url` fuera de `remotePatterns` o relativo con `..`.
8. Iniciar sesión como admin con segundo factor en Playwright usando `@clerk/testing`. Si el login de test no marca el segundo factor, `requireAdmin()` rechaza y no hay e2e del admin.
9. Un `POST` cross-site a una página, sin header `next-action`, no ejecuta nada y el proxy lo ve sin sesión.
10. `z.uuid()` de Zod 4 acepta los UUID v4 de `gen_random_uuid()`.
11. `prefetch={false}` alcanza para que la navegación normal no llegue a 30 requests en 10 s.
