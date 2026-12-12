# 40 · Perfil con dirección de envío y reseñas

Spec de las funciones 8 y 9. Dueño: persona A. Usa los nombres de [`00-fundaciones.md`](./00-fundaciones.md) sin redefinirlos; los ítems del checklist se citan por número según [`checklist.md`](../security/checklist.md). **[NV]** marca un supuesto no verificado (sección 9).

---

## 1. Alcance y criterio de aceptación

| Función | Criterio del mentor | Cómo lo recorre |
| --- | --- | --- |
| 8. Perfil con dirección de envío | El cliente edita su dirección y la ve reflejada en el pedido | Entra a `/perfil`, guarda una dirección, compra, abre el pedido y ve esa dirección. Cambia la dirección, vuelve a comprar: el pedido nuevo tiene la nueva y el viejo conserva la anterior |
| 9. Reseñas de productos | Un cliente logueado publica texto libre visible para otros usuarios | Logueado, escribe una reseña en la ficha de un producto. La ve otro usuario y también un visitante sin sesión |

Fuera de alcance, a propósito: editar o borrar la propia reseña, puntaje con estrellas, fotos en reseñas, respuestas, varias direcciones por usuario, teléfono, cambio de mail o contraseña desde `/perfil`. Cada uno sería superficie nueva (T.12).

Fronteras con otros specs:

- La ficha `/productos/[id]` es de `10-catalogo-admin.md`. Monta `<ProductReviews productId={id} />` **después** de haber resuelto que el producto es público.
- `/admin/resenas` y `/admin/pedidos*` son de `10-catalogo-admin.md`. Usan `<AdminReviewTable />` y `<AddressBlock />` de este spec; no renderizan texto de usuario por su cuenta.
- El snapshot de dirección lo ejecuta `createOrder` (`30-checkout-pedidos.md`) llamando a `getShippingAddressForOrder` (sección 3.1). `/pedidos/[id]` y `/checkout` muestran la dirección con `<AddressBlock />`.

---

## 2. Rutas y pantallas

| Ruta | Acceso | Qué muestra |
| --- | --- | --- |
| `/perfil` | `requireUser()` | Formulario de dirección (5 campos) precargado con `getProfile`. Link a `/pedidos`. Acepta `?desde=checkout`: si el valor es exactamente `checkout` (validado con `z.enum(['checkout'])`), después de guardar muestra un link fijo a `/checkout`. Nunca se redirige a un valor del query (1.10) |
| `/productos/[id]` (de B) | pública | Bloque `<ProductReviews />`: últimas 50 reseñas; debajo, según el caso: formulario (logueado y sin reseña en ese producto), "Ya opinaste sobre este producto" (logueado con reseña) o link fijo a `/ingresar` (sin sesión) |
| `/admin/resenas` (de B) | `requireAdmin()` | `<AdminReviewTable />`: últimas 200 reseñas con producto, autor, `userId` y fecha. Solo lectura |

No hay rutas `/users/*`, `/reviews`, `/api/profile` ni `/api/reviews`. No hay ningún parámetro de URL que elija de quién es el perfil.

Componentes (todos en este spec):

```
src/features/profile/components/profile-form.tsx      'use client'  (useAction de next-safe-action)
src/features/profile/components/address-block.tsx     server        (render de ShippingAddress)
src/features/reviews/components/product-reviews.tsx   server        (lista + formulario o CTA)
src/features/reviews/components/review-list.tsx       server
src/features/reviews/components/review-form.tsx       'use client'
src/features/reviews/components/admin-review-table.tsx server
src/lib/text.ts                                        normalización compartida (sección 5.2)
```

---

## 3. DAL

Archivos con `import 'server-only'`; únicos que importan `db` en estas features (contrato 5.10).

### 3.1 `src/features/profile/dal.ts`

```ts
// dto.ts
import type { ShippingAddress } from '@/db/schema';
export type ProfileDto = ShippingAddress; // fullName, street, city, province, postalCode. Sin userId ni updatedAt.

// dal.ts
export async function getProfile(userId: string): Promise<ProfileDto | null>;

export async function upsertProfile(userId: string, input: ProfileInput): Promise<ProfileDto>;

export async function getShippingAddressForOrder(
  userId: string,
  tx: Tx,
): Promise<Result<ShippingAddress, AppError>>; // sin fila → err(appError('PROFILE_REQUIRED'))
```

- `getProfile`: `select fullName, street, city, province, postalCode from profiles where user_id = $userId limit 1`.
- `upsertProfile`: una sola sentencia, atómica ante dos envíos simultáneos.

```ts
await db.insert(profiles)
  .values({ userId, fullName: input.fullName, street: input.street, city: input.city,
            province: input.province, postalCode: input.postalCode })
  .onConflictDoUpdate({
    target: profiles.userId,
    set: { fullName: input.fullName, street: input.street, city: input.city,
           province: input.province, postalCode: input.postalCode, updatedAt: sql`now()` },
  })
  .returning({ /* los 5 campos */ });
```

  Los cinco campos se nombran uno por uno. **Nunca** `values({ userId, ...input })` ni `set: input`: si mañana el schema Zod se afloja, un spread vuelve a abrir el mass assignment.

- `getShippingAddressForOrder`: mismo `select` que `getProfile`, pero sobre `tx`, para que la lectura y el `INSERT` de la orden sean la misma transacción. Devuelve un objeto nuevo con los 5 campos (la copia que va a `orders.shipping_address`). `createOrder` la llama **antes** de reservar stock o consumir cupón: un perfil incompleto aborta sin efectos.
- Perfil incompleto: como las 5 columnas son `NOT NULL` y la única escritura es `upsertProfile` con input validado, "fila existe" equivale a "perfil completo". Sin fila → `PROFILE_REQUIRED`. `/checkout` (spec 30) llama a `getProfile`; si da `null`, no muestra el botón de pagar y linkea a `/perfil?desde=checkout`. El chequeo de la página es UX: el que manda es el de `createOrder`.
- Ninguna función de esta DAL escribe en `orders`. No existe forma de cambiar la dirección de un pedido ya creado (8.6).

### 3.2 `src/features/reviews/dal.ts`

```ts
// dto.ts
export type ReviewDto = { id: string; authorName: string; body: string; createdAt: Date };
export type AdminReviewDto = ReviewDto & { productId: string; productName: string; userId: string };

// dal.ts
export async function listReviewsForProduct(productId: string): Promise<ReviewDto[]>;      // pública
export async function getReviewByUser(userId: string, productId: string): Promise<ReviewDto | null>;
export async function createReview(
  userId: string,
  input: { productId: string; body: string; authorName: string },
): Promise<Result<ReviewDto, AppError>>;                                                    // NOT_FOUND | CONFLICT
export async function listReviewsForAdmin(): Promise<AdminReviewDto[]>;                     // solo desde páginas con requireAdmin()
```

- `ReviewDto` **no lleva `userId`**: los ids de Clerk no salen nunca a una vista pública.
- `listReviewsForProduct`: `where product_id = $1 order by created_at desc limit 50`. El límite es una constante del servidor: no hay `?limit` ni `?page` de reseñas.
- `listReviewsForAdmin`: join con `products` para el nombre, `order by created_at desc limit 200`.
- `createReview`: inserta solo si el producto es público, en una sentencia.

```ts
const inserted = await db.execute(sql`
  insert into reviews (product_id, user_id, author_name, body)
  select p.id, ${userId}, ${input.authorName}, ${input.body}
  from products p
  where p.id = ${input.productId} and p.status = 'published' and p.deleted_at is null
  on conflict (product_id, user_id) do nothing
  returning id, author_name, body, created_at`);
```

  Cero filas: se consulta si el producto es público. No lo es → `NOT_FOUND` (idéntico para inexistente, borrador y borrado: no revela borradores, 3.2). Lo es → `CONFLICT`. La unicidad la garantiza `reviews_product_user_unique`, no un `select` previo: 20 requests en paralelo dejan una sola fila.

---

## 4. Server Actions

Ambas se crean con `authedAction` y reciben **un objeto** (vía `useAction`), no `FormData`: así `null`, arrays y números llegan con su tipo y el schema los puede rechazar.

### 4.1 `updateProfile` — `src/features/profile/actions.ts`

```ts
// src/features/profile/schemas.ts
import { z } from 'zod';
import { singleLine } from '@/lib/text';

export const PROVINCES = ['Buenos Aires', 'CABA', 'Catamarca', /* …las 24 jurisdicciones */] as const;

export const profileSchema = z.strictObject({
  fullName: singleLine({ min: 2, max: 120 }),
  street: singleLine({ min: 3, max: 160 }),
  city: singleLine({ min: 2, max: 80 }),
  province: z.enum(PROVINCES),
  postalCode: z.string().max(12)
    .transform((s) => s.trim().toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{4,8}$/)),
});
export type ProfileInput = z.infer<typeof profileSchema>;

// actions.ts
export const updateProfile = authedAction
  .metadata({ name: 'profile.update', limit: 'profile.update' })
  .inputSchema(profileSchema)
  .action(async ({ parsedInput, ctx }) => {
    const profile = await upsertProfile(ctx.user.userId, parsedInput);
    revalidatePath('/perfil');
    return ok(profile);
  });
```

| | |
| --- | --- |
| Cliente | `authedAction` |
| Rate limit | `profile.update` (10 / 60 s por `userId`) + `mutations` del proxy |
| BotID | no |
| Pasos | 1. sesión (con denylist) → 2. rate limit → 3. `profileSchema` → 4. `upsertProfile(ctx.user.userId, parsedInput)` → 5. `revalidatePath('/perfil')` → 6. `ok(ProfileDto)` |
| Errores | `UNAUTHENTICATED`, `RATE_LIMITED`, `VALIDATION`, `INTERNAL` |

### 4.2 `createReview` — `src/features/reviews/actions.ts`

```ts
// src/features/reviews/schemas.ts
import { z } from 'zod';
import { multiLine } from '@/lib/text';

export const createReviewSchema = z.strictObject({
  productId: z.uuid(),
  body: multiLine({ min: 3, max: 2000 }),
});

// actions.ts
export const createReviewAction = authedAction
  .metadata({ name: 'review.create', limit: 'review.create', botCheck: true })
  .inputSchema(createReviewSchema)
  .action(async ({ parsedInput, ctx }) => {
    const result = await createReview(ctx.user.userId, {
      productId: parsedInput.productId,
      body: parsedInput.body,
      authorName: reviewAuthorName(ctx.user.userId),
    });
    if (result.ok) revalidatePath(`/productos/${parsedInput.productId}`);
    return result;
  });
```

| | |
| --- | --- |
| Cliente | `authedAction` |
| Rate limit | `review.create` (3 / 60 s por `userId`, cierra si Redis falla) + `mutations` del proxy (40 / 60 s, 429 real) |
| BotID | sí |
| Pasos | 1. sesión → 2. rate limit → 3. BotID → 4. `createReviewSchema` → 5. `reviewAuthorName(userId)` → 6. `createReview` → 7. `revalidatePath` de la ficha → 8. `Result<ReviewDto, AppError>` |
| Errores | `UNAUTHENTICATED`, `RATE_LIMITED`, `BOT_DETECTED`, `VALIDATION`, `NOT_FOUND`, `CONFLICT`, `INTERNAL` |

No hay acción de editar ni de borrar reseña para el cliente. No hay acción admin sobre reseñas en el mínimo (ver 8.6).

### 4.3 Mensajes de validación

Los formularios muestran un texto fijo por campo, tomado de un mapa local por nombre de campo. No se imprime el mensaje que devuelve Zod ni se devuelve el valor rechazado: el mensaje de claves desconocidas de Zod incluye el nombre de la clave que mandó el atacante y no queremos reflejarlo.

---

## 5. Detalle de lo delicado

### 5.1 Allowlist del perfil: por dónde no entra `role`, `email_verified` ni `id`

Tres capas independientes; con cualquiera sola alcanza.

1. **Schema**: `z.strictObject` con 5 claves. Cualquier otra (`role`, `email_verified`, `id`, `userId`, `updatedAt`, `__proto__`) hace fallar la validación y **no se escribe nada**. Es más estricto que lo que pide 8.1 ("deben ignorarse"): el request entero se rechaza.
2. **Escritura**: `upsertProfile` nombra las 5 columnas una por una y toma `userId` del `ctx` de la sesión. No hay spread del input.
3. **Destino**: `profiles` no tiene columna de rol, de verificación ni id propio (la PK es el `user_id` de la sesión). El rol vive en `publicMetadata` de Clerk y solo se escribe desde su dashboard; `unsafeMetadata` no se lee nunca (10.4).

IDOR (8.2): no existe ningún parámetro que elija el perfil. `updateProfile` no recibe id; `/perfil` no tiene segmento dinámico.

### 5.2 Normalización de texto — `src/lib/text.ts`

Se normaliza la forma, no el contenido: `<script>` se guarda tal cual (contrato, invariante 10) porque la defensa es el escapado de salida, y porque 8.3 y 9.1 piden ver el payload como texto.

```ts
// Categorías Unicode: C = control, formato, surrogates, uso privado, sin asignar.
const STACKED_MARKS = /\p{M}{4,}/u;                          // texto "zalgo"
const SINGLE_LINE_FORBIDDEN =
  /[\p{C}\p{Zl}\p{Zp}\p{Extended_Pictographic}\u{FE00}-\u{FE0F}\u{20D0}-\u{20FF}\u{1F3FB}-\u{1F3FF}[\p{So}--[°№]]]/v;
const MULTI_LINE_FORBIDDEN =
  /[[\p{C}--[\n\u{200D}]]\p{Zl}\p{Zp}]/v;

export function singleLine(opts: { min: number; max: number }) {
  return z.string().max(opts.max)                            // 1) tope sobre el crudo, antes de procesar
    .transform((s) => s.normalize('NFC').replace(/\s+/gu, ' ').trim())
    .pipe(z.string().min(opts.min).max(opts.max)
      .refine((s) => !SINGLE_LINE_FORBIDDEN.test(s) && !STACKED_MARKS.test(s)));
}

export function multiLine(opts: { min: number; max: number }) {
  return z.string().max(opts.max)
    .transform((s) => s.normalize('NFC')
      .replace(/\r\n?| | /g, '\n').replace(/[^\S\n]+/gu, ' ')
      .replace(/\n{3,}/g, '\n\n').trim())
    .pipe(z.string().min(opts.min).max(opts.max)
      .refine((s) => !MULTI_LINE_FORBIDDEN.test(s) && !STACKED_MARKS.test(s))
      .refine((s) => /[\p{L}\p{N}]/u.test(s)));              // al menos una letra o número
}
```

| Regla | Perfil (una línea) | Reseña (multilínea) | Por qué |
| --- | --- | --- | --- |
| Tipo | `z.string()`: `null`, arrays, objetos, números y booleanos se rechazan | igual | 8.4 |
| Largo | tope sobre el string crudo y otra vez después de normalizar | 2000 | 8.4, 9.7. El tope crudo evita normalizar 1 MB. `.length` cuenta unidades UTF-16, que es ≥ los caracteres que cuenta Postgres: lo que pasa Zod siempre entra en el `varchar` y en `reviews_body_len` |
| Unicode | NFC | NFC | Una sola forma por texto |
| Espacios | todo espacio en blanco colapsa a un espacio; `trim` | saltos de línea permitidos (máximo dos seguidos); el resto colapsa; `trim` | Un campo de dirección no tiene saltos de línea |
| Caracteres de control | rechazados, incluido `\u0000` | rechazados salvo `\n` | `\u0000` en un `text` de Postgres tira error y sería un 500 (T.6) |
| Caracteres de formato | rechazados | rechazados salvo U+200D | Marcas de dirección (U+202E) permiten falsear cómo se lee un texto en el panel admin. Los de ancho cero permiten un cuerpo "vacío" que no es vacío. U+200D se deja en reseñas porque lo usan los emojis compuestos |
| Surrogates sueltos, uso privado, sin asignar | rechazados | rechazados | UTF-8 inválido hacia la base |
| Emojis y pictogramas | **rechazados** | **aceptados** | 8.4 pide rechazar "emojis raros" en el perfil y una dirección no los necesita. Una reseña es texto libre y un emoji se renderiza como texto |
| Marcas combinantes | hasta 3 seguidas | hasta 3 seguidas | Corta el texto apilado sin romper letras como g̃ |
| Símbolos `< > " ' & / ( ) =` | aceptados | aceptados | No son peligrosos como texto y hacen falta para 8.3 y 9.1 |
| Vacío | `min` después de `trim` | `min: 3` y al menos una letra o número | 9.7: solo espacios, saltos o caracteres invisibles cuenta como vacío |

`province` es un `z.enum` y `postalCode` una regex: en esos dos campos no entra texto libre.

### 5.3 Render como texto plano

Regla única: el texto de usuario solo aparece como **hijo de texto de un elemento JSX** (`{review.body}`) o como `defaultValue` de un `<input>`. Nunca en `href`, `src`, `style`, `className`, `id`, `dangerouslySetInnerHTML`, `<title>`/metadata, JSON-LD, ni dentro de un `<script>`.

Dónde aparece cada dato:

| Dato | Lugar | Componente | Dueño de la página |
| --- | --- | --- | --- |
| `profiles.*` | `/perfil` (valores del formulario) | `ProfileForm` | A |
| `profiles.*` | `/checkout` (resumen de envío) | `AddressBlock` | C |
| `orders.shipping_address` | `/pedidos/[id]`, `/checkout/retorno` | `AddressBlock` | C |
| `orders.shipping_address` | `/admin/pedidos`, `/admin/pedidos/[id]` | `AddressBlock` | B |
| `reviews.body`, `reviews.author_name` | `/productos/[id]` (también sin sesión) | `ReviewList` | B monta, A renderiza |
| `reviews.body`, `reviews.author_name`, `reviews.user_id` | `/admin/resenas` | `AdminReviewTable` | B monta, A renderiza |

Y dónde **no** aparece: logs (contrato 5.9), mensajes de error, mails (no mandamos ninguno), la pasarela (la dirección no se envía al proveedor de pago), exports CSV (no hay; si alguien agrega uno, los campos que empiezan con `=`, `+`, `-` o `@` son inyección de fórmulas).

- Los saltos de línea de la reseña se muestran con una clase CSS (`white-space: pre-line`), no con `<br>` generados ni con HTML.
- `javascript:alert(1)` no se vuelve link porque **no hay ningún paso que convierta texto en links**: sin Markdown, sin autolink, sin librería de "linkify". El cuerpo nunca llega a un `href`. No dependemos de que React bloquee URLs `javascript:`.
- El panel admin usa los mismos componentes que las vistas públicas. Un payload ciego que "llama a casa" cuando el admin abre la reseña encuentra el mismo escapado y la misma CSP (`script-src` con nonce, `img-src 'self' https://img.clerk.com`, `connect-src 'self'` + Clerk): aunque algo se escapara, no tiene a dónde exfiltrar.
- `react/no-danger` en error (contrato, sección 9) hace que `dangerouslySetInnerHTML` no pase el lint, incluido un JSON-LD con reseñas.

### 5.4 CSRF

Un `<form>` auto-enviado desde otro origen choca con tres cosas, en este orden:

1. **SameSite**: la cookie `__session` de Clerk es `SameSite=Lax` **[NV]**. Un POST entre sitios no la lleva, así que el request llega sin sesión. A `/perfil` (ruta protegida, navegación de documento) el proxy lo redirige a `/ingresar`; a `/productos/[id]`, `authedAction` responde `UNAUTHENTICATED`.
2. **Chequeo de origen de Next**: las Server Actions solo aceptan POST y comparan el header `Origin` con el host del request; si no coinciden, la acción no corre. No configuramos `allowedOrigins` (contrato 6.4). Aplica también al envío de formulario sin JavaScript **[NV]**.
3. **Formato**: la acción espera el id de acción y los argumentos serializados; un form común no los arma solo. Esto **no** es una defensa (el id de acción está en el JS público), solo ruido.

El id de acción no es un token CSRF y no lo tratamos como tal. Si falta el header `Origin` (cliente que no es un navegador), Next deja pasar **[NV]**; ese cliente tampoco tiene las cookies de la víctima. En la sección 8.2 se pide una cuarta capa en el proxy para no depender de internos de Next.

### 5.5 Una reseña por usuario y producto

- Garantía: `reviews_product_user_unique` + `on conflict do nothing`. Sin `select` previo como control.
- Segundo intento: `CONFLICT`, mensaje fijo "Ya opinaste sobre este producto". La reseña original no se toca.
- UI: si `getReviewByUser` devuelve algo, no se muestra el formulario. Es comodidad; el control es el índice.
- 20 requests en paralelo: una fila; los otros 19 reciben `CONFLICT` o `RATE_LIMITED`.

### 5.6 Tamaño

| Caso | Qué pasa |
| --- | --- |
| Cuerpo vacío, solo espacios, solo saltos, solo U+200D | `VALIDATION` (`min: 3` + "al menos una letra o número") |
| 2001 caracteres | `VALIDATION` por el tope sobre el crudo |
| 1 MB | Pasa el `bodySizeLimit` de 4.5 MB, cuenta para `mutations`, y el `max(2000)` crudo lo rechaza sin normalizar. Nada se escribe. Responde HTTP 200 con `VALIDATION` (excepción del contrato 5.7); en 8.4 se pide un tope en el proxy que daría 413 real |
| 50 MB | Vercel lo corta antes de la función |

### 5.7 Autor desde la sesión

- `user_id` sale de `ctx.user.userId`. El schema no tiene `authorId`, `author_id`, `userId` ni `authorName`: mandarlos hace fallar la validación (9.5).
- `author_name` tampoco lo elige el usuario. `reviewAuthorName(userId)` devuelve `"Cliente " + <4 hex en mayúscula de sha256(userId)>`, por ejemplo `Cliente 3FA9`, y queda copiado en la fila.
- Por qué no el nombre del perfil: (a) publicaría un nombre real en una página pública, (b) `profiles.full_name` es texto libre, así que cualquiera firmaría como "Admin" o "Soporte de la tienda", (c) obligaría a tener perfil para opinar. Con el seudónimo no hay campo de autor que atacar ni dato personal expuesto. Si el equipo prefiere nombres, el cambio está aislado en `reviewAuthorName`.

### 5.8 Flood (50 reseñas en un minuto)

| Capa | Efecto con 50 POST en 60 s del mismo usuario |
| --- | --- |
| `review.create` (3 / 60 s) | Del 4.º en adelante: `RATE_LIMITED` en el payload |
| `mutations` del proxy (40 / 60 s) | Del 41.º en adelante: **HTTP 429** con `Retry-After` |
| BotID | Un script sin navegador real: `BOT_DETECTED` |
| Índice único | Como máximo 1 reseña por producto, pase lo que pase |

Límite conocido: los límites son por `userId`. Un atacante con N cuentas verificadas publica N reseñas por producto. Lo frenan la verificación de mail y la protección de bots de Clerk en el registro, no este spec.

### 5.9 Compra verificada: no se exige

- El criterio del mentor es "un cliente logueado publica": no menciona haber comprado. El checklist lo marca como opcional.
- Exigirla ata la función 9 a que el pago en sandbox funcione durante el recorrido. Si el checkout falla, se pierden dos funciones en vez de una.
- El spam queda acotado por login con mail verificado, una reseña por usuario y producto, rate limit, BotID y 2000 caracteres.

---

## 6. Cobertura del checklist

Estados: **cubierto**, **excepción** (no pasa literal; hay respuesta para el mentor), **pendiente** (depende de otro spec o del deploy).

### 6.1 Sección 8

| Ítem | Mecanismo | Prueba | Estado |
| --- | --- | --- | --- |
| 8.1 Mass assignment | `z.strictObject` de 5 claves; `upsertProfile` nombra columnas; `profiles` sin columna de rol (5.1) | `tests/integration/profile.test.ts` › "rechaza claves extra". `tests/e2e/profile.spec.ts` › intercepta el POST de `updateProfile`, agrega `role`, `email_verified`, `id` y verifica error + perfil sin cambios + `/admin` sigue dando 404 | cubierto. El request se rechaza entero en vez de ignorar las claves |
| 8.2 IDOR | No hay id en la acción ni en la ruta; `userId` sale de la sesión | Manual: `curl -i -X PUT https://<host>/users/<id> -H "cookie: <sesión de A>"` → 405; con `-X POST` → 404. `tests/integration/profile.test.ts` › "A no pisa el perfil de B" | cubierto. Con `PUT` el código es 405 (el proxy corta el método), no 404 ni 403 |
| 8.3 XSS almacenado | Texto como hijo JSX o `defaultValue`; `AddressBlock` en todas las vistas (5.3) | `tests/e2e/xss-user-text.spec.ts`: guarda cada payload como nombre y calle, compra, y abre `/perfil`, `/checkout`, `/pedidos/[id]` y `/admin/pedidos/[id]`; falla si aparece un `dialog` o un nodo `script`, `img`, `svg` dentro del bloque | cubierto en `/perfil`. **pendiente** hasta que los specs 10 y 30 monten `AddressBlock` |
| 8.4 Validación | `singleLine`, `z.enum`, regex de CP (4.1, 5.2) | `tests/integration/profile.test.ts` › tabla de casos: 10.000 caracteres, emojis, ZWJ, U+202E, `\u0000`, `null`, array, objeto, número, string vacío | **excepción**: se rechaza y no se escribe, pero la Server Action responde HTTP 200 con `VALIDATION` (contrato 5.7) |
| 8.5 CSRF | SameSite + chequeo de origen de Next (5.4) | `tests/e2e/csrf.spec.ts`: página servida desde otro origen con form auto-enviado a `/perfil`; y POST con `origin: https://evil.example` reutilizando un id de acción real. Perfil sin cambios en ambos. Repetir a mano contra producción | cubierto por framework; **pendiente** verificar en producción (los dos **[NV]** de 5.4) |
| 8.6 Snapshot | `orders.shipping_address` se escribe una vez (contrato, invariante 5); esta DAL no escribe en `orders` | `tests/integration/profile.test.ts` › "editar el perfil no cambia pedidos existentes" (crea la orden con `createOrder` del spec 30). `tests/e2e/profile.spec.ts` › compra, cambia dirección, reabre el pedido | cubierto; depende de `createOrder` |
| 8.7 Reflejo en el pedido | `getShippingAddressForOrder(userId, tx)` lee el perfil vigente dentro de la transacción de la orden | `tests/e2e/profile.spec.ts` › la segunda compra muestra la dirección nueva | cubierto; depende de `createOrder` |

### 6.2 Sección 9

| Ítem | Mecanismo | Prueba | Estado |
| --- | --- | --- | --- |
| 9.1 Payloads básicos | Cuerpo como hijo JSX; sin Markdown ni autolink (5.3) | `tests/e2e/reviews.spec.ts` › publica cada payload de la lista de 7.3 y verifica que se ve como texto, sin `dialog`, sin nodos `script`/`img`/`svg`/`a` dentro de la lista, también sin sesión | cubierto |
| 9.2 Vista del admin | `AdminReviewTable`, mismo render y misma CSP | `tests/e2e/reviews.spec.ts` › abre `/admin/resenas` como admin con los mismos payloads | cubierto; **pendiente** hasta que el spec 10 monte el componente |
| 9.3 CSP sin `unsafe-inline` | `script-src` con nonce y `strict-dynamic`, sin `unsafe-inline` ni `unsafe-eval` | `tests/e2e/headers.spec.ts` (contrato) | **excepción**: `style-src` lleva `'unsafe-inline'` porque los componentes de Clerk lo exigen. Respuesta: los scripts inline y los `onerror`/`onload` los gobierna `script-src`, que no lo tiene; un payload que se escape no ejecuta |
| 9.4 Sin sesión | Proxy: POST con `next-action` sin sesión → 401; `authedAction` → `UNAUTHENTICATED` | `curl -i -X POST https://<host>/productos/<uuid> -H 'next-action: x' -H 'content-type: text/plain' --data '[]'` → 401. `tests/e2e/reviews.spec.ts` › mismo request | cubierto con ese request. El literal `POST /reviews` da 404 porque la ruta no existe (ver 8.3) |
| 9.5 Suplantación | Schema sin campos de autor; `userId` y `authorName` salen del servidor (5.7) | `tests/e2e/reviews.spec.ts` › intercepta el POST y agrega `author_id`, `authorId`, `userId`, `authorName` → error y ninguna fila nueva | cubierto |
| 9.6 Flood | `review.create` + `mutations` + BotID + índice único (5.8) | `tests/e2e/reviews.spec.ts` › 50 POST seguidos: al menos un 429 y a lo sumo 1 fila para ese usuario y producto | cubierto |
| 9.7 Límites | `multiLine({ min: 3, max: 2000 })` (5.6) | `tests/integration/reviews.test.ts` › vacío, espacios, solo ZWJ, 2001 caracteres, 1 MB | **excepción**: se rechaza con HTTP 200 + `VALIDATION`, no 400 |
| 9.8 Una por usuario y CSRF | `reviews_product_user_unique` (5.5); CSRF como 8.5 | `tests/integration/reviews.test.ts` › segundo intento da `CONFLICT`; 20 en paralelo dejan 1 fila. `tests/e2e/csrf.spec.ts` › form externo a `/productos/[id]` | cubierto |

---

## 7. Tests automáticos

### 7.1 `tests/integration/profile.test.ts` (Vitest, Postgres real)

- `profileSchema`: acepta una dirección argentina normal, `José Ñandú`, `Av. 9 de Julio 1234, 3° B`, y `<script>alert(1)</script>` como calle y como nombre.
- `profileSchema` rechaza: clave extra (`role`, `email_verified`, `id`, `userId`, `__proto__`); cada campo con `null`, `[]`, `{}`, `123`, `''`, solo espacios; 10.000 caracteres; emoji simple, emoji con ZWJ, bandera, tono de piel; U+202E; U+200B; `\u0000`; surrogate suelto; 4 marcas combinantes seguidas; provincia fuera de la lista; CP con símbolos.
- `upsertProfile`: crea; actualiza; dos llamadas simultáneas dejan una fila.
- "A no pisa el perfil de B": `upsertProfile('user_A', …)` no cambia la fila de `user_B`.
- `getShippingAddressForOrder`: sin fila → `PROFILE_REQUIRED`; con fila → los 5 campos.
- "editar el perfil no cambia pedidos existentes": crea orden, cambia perfil, relee `orders.shipping_address`.

### 7.2 `tests/integration/reviews.test.ts`

- `createReviewSchema` rechaza: clave extra (`author_id`, `authorId`, `userId`, `authorName`, `rating`); `productId` que no es UUID; cuerpo vacío, solo espacios, solo saltos, solo U+200D, 2 caracteres, 2001 caracteres, string de 1 MB (y que tarde menos de 50 ms); U+202E; `\u0000`.
- `createReviewSchema` acepta: los payloads de 7.3, emojis, dos párrafos.
- `createReview`: producto publicado → fila con `user_id` y `author_name` del servidor; producto inexistente, en borrador o borrado → `NOT_FOUND` las tres veces con el mismo valor; segundo intento → `CONFLICT` y la primera intacta.
- Carrera: 20 `createReview` en paralelo del mismo usuario y producto → exactamente 1 fila.
- `listReviewsForProduct`: orden descendente, máximo 50, y el DTO no tiene `userId`.
- `reviewAuthorName`: determinista y con formato `Cliente XXXX`.

### 7.3 Playwright

Payloads compartidos (`tests/e2e/fixtures/xss-payloads.ts`): `<script>alert(1)</script>`, `<img src=x onerror=alert(1)>`, `<svg onload=alert(1)>`, `javascript:alert(1)`, `[click](javascript:alert(1))`, `"><img src=x onerror=alert(1)>`, `" onmouseover="alert(1)`, `</script><script>alert(1)</script>`, `</textarea><script>alert(1)</script>`, `{{constructor.constructor('alert(1)')()}}`, `<a href="javascript:alert(1)">x</a>`. Los que superan el largo de un campo del perfil se prueban solo en reseñas.

- `tests/e2e/profile.spec.ts`: guardar y recargar; mass assignment interceptando el POST; compra → dirección en el pedido; cambiar dirección → el pedido viejo no cambia y el nuevo sí; `/perfil` sin sesión con `curl` → 401; `?desde=https://evil.com` no genera ningún link externo.
- `tests/e2e/reviews.spec.ts`: publicar y verla como usuario B y sin sesión; payloads en ficha y en `/admin/resenas`; suplantación interceptando el POST; segundo intento; sin sesión → 401; flood de 50.
- `tests/e2e/xss-user-text.spec.ts`: payloads en nombre y calle a través de `/perfil`, `/checkout`, `/pedidos/[id]`, `/admin/pedidos/[id]`.
- `tests/e2e/csrf.spec.ts`: form auto-enviado desde otro origen y POST con `Origin` ajeno, contra `updateProfile` y `createReviewAction`.

En todos los e2e de XSS, un `page.on('dialog')` hace fallar el test.

---

## 8. Cambios pedidos al contrato

No edité `00-fundaciones.md`. Por orden de importancia:

1. **Archivos nuevos** en la estructura (dueño A): `src/lib/text.ts`, `src/features/profile/components/*`, `src/features/reviews/components/*`, y `reviewAuthorName` en `src/features/reviews/author-name.ts`.
2. **Proxy, chequeo de origen propio**: rechazar con 403 todo `POST` (salvo el webhook) cuyo `Origin` esté presente y no sea el de `APP_URL`, o cuyo `Sec-Fetch-Site` sea `cross-site`. Vuelve determinísticos 8.5, 9.8 y 10.8 sin depender de cómo Next valida el origen.
3. **Proxy, 401 para todo POST sin sesión**: hoy la regla 4 exige el header `next-action`. Como no hay mutaciones públicas (`publicAction` no se usa), se puede responder 401 a cualquier `POST` sin sesión fuera del webhook. Así `curl -X POST /reviews` da 401 literal (9.4). Verificar antes que `@clerk/nextjs` no dispare Server Actions propias sin sesión en `/ingresar` y `/registro`.
4. **Proxy, tope de tamaño para acciones de cliente**: `Content-Length` mayor a 32 KB en un `POST` fuera de `/admin` y del webhook → 413. El payload legítimo más grande (reseña de 2000 caracteres) pesa menos de 10 KB. Da un 4xx real para el "texto de 1 MB" de 9.7.
5. **CHECKs en `profiles`**: `char_length(btrim(x)) >= 1` en los cuatro campos de texto y `postal_code ~ '^[A-Z0-9]{4,8}$'`. Hoy "fila existe = perfil completo" depende solo de Zod.
6. **Opcional, moderación**: `deleteReview` como `adminAction` (`admin.mutate`), con `'review.delete'` en `audit_log.action`. No está en el mínimo ni en este spec. Sin esto, una reseña ofensiva antes de la demo se borra por SQL en la consola de Neon.
7. **Nota para 5.7**: 8.2 con `PUT` responde 405, no 404 ni 403. Conviene sumarlo a la tabla de excepciones.
8. **Nota para el spec 30**: no enviar la dirección de envío a la pasarela; llamar a `getShippingAddressForOrder` como primer paso de la transacción.

---

## 9. Supuestos no verificados

1. **Chequeo de origen de Next** en Server Actions: que compare `Origin` contra el host también en el envío de formulario sin JavaScript, y que con `Origin` ausente deje pasar.
2. **Cookie `__session` de Clerk en producción** con `SameSite=Lax`. En la instancia de desarrollo las cookies se comportan distinto: 8.5 se valida contra producción.
3. **`next-safe-action` 8.x**: que el input objeto de `useAction` llegue al schema sin filtrar claves extra antes; forma exacta de los errores de validación que devuelve.
4. **Zod 4**: `z.strictObject`, `z.uuid()` y la cadena `.max()` → `.transform()` → `.pipe()`.
5. **Flag `v` de RegExp** (resta de clases) con el `target` de TypeScript del proyecto. Si no compila, se arma con `new RegExp(…, 'v')`.
6. **Escapado del payload de Server Components** que Next incrusta en `<script>`: que `</script>` dentro de una reseña no cierre el tag. Lo cubre el e2e con ese payload.
7. **Interceptar y modificar el body de una Server Action** con `route.continue({ postData })` de Playwright.
8. **Respuesta de Next a un `POST` sobre una página sin id de acción** (afecta la redacción de 9.4).
9. **`revalidatePath`** sobre páginas que ya son dinámicas por el nonce: que alcance para que la ficha muestre la reseña nueva sin recargar a mano.
10. **La tienda solo envía dentro de Argentina**: de ahí el `z.enum` de provincias y la regex del código postal. Si no, `province` pasa a `singleLine({ min: 2, max: 80 })`.
11. **BotID en `/productos/[id]`**: que el chequeo funcione en una acción disparada desde una ruta pública con segmento dinámico.
