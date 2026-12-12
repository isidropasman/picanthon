# 20 · Carrito y cupón

Spec de las funciones 4 y 5. Dueño: persona C. Usa los nombres de [`00-fundaciones.md`](./00-fundaciones.md) (schema, helpers, clientes de acción, límites, plata) sin redefinirlos. Los ítems del checklist se citan por número según [`docs/security/checklist.md`](../security/checklist.md). Lo marcado **[NV]** está en la sección 9.

Idea central: **el carrito y el cupón aplicado al carrito son estado blando**. No guardan precios ni descuentos, solo `product_id + qty` y `coupon_id`. Todo monto se recalcula desde la base en cada lectura. Lo único duro (atómico, con constraints) pasa dentro de `createOrder`, que es del spec `30-checkout-pedidos.md` y llama a las primitivas definidas acá.

---

## 1. Alcance y criterio de aceptación

| Función | Criterio del mentor | Cómo se cumple |
| --- | --- | --- |
| 4. Carrito | Agregar productos, cambiar cantidades y quitar ítems, con el total calculado en el servidor | Tres Server Actions (`addCartItem`, `setCartItemQty`, `removeCartItem`). La página `/carrito` muestra subtotal, descuento y total que salen de `computeCartTotals(userId)` |
| 5. Cupón | Un código válido aplica el descuento y uno inválido se rechaza | `applyCoupon` y `removeCoupon`. Un rechazo, sea cual sea el motivo, devuelve `COUPON_INVALID` con su único mensaje |

Fuera de alcance: carrito de invitado, badge con contador en el header, "guardar para después", ABM de cupones (se cargan por seed), varios cupones por compra.

### Frontera con `30-checkout-pedidos.md`

| Es de este spec | Es del spec 30 |
| --- | --- |
| Tablas `cart_items` y `cart_coupons`: toda lectura y escritura | `createOrder`: la transacción que reserva stock, congela la orden y decide cuándo vaciar el carrito |
| `computeCartTotals`, `reconcileCart`, `lockUserCart`, `clearCart` | Cuándo y en qué orden llamarlas |
| Validación del cupón (`evaluateCoupon`) y primitivas `consumeCoupon` / `releaseCoupon` | Llamar a `consumeCoupon` dentro de su `Tx` y a `releaseCoupon` al cancelar o expirar |
| Avisos (`CartNotice`) | Cómo se los muestra al usuario cuando `createOrder` aborta |

Las mutaciones del carrito **no leen ni tocan órdenes**. Cambiar el carrito con una orden `pending` viva no altera esa orden (invariante 5 del contrato: la orden es una foto). Si el spec 30 decide además rechazar mutaciones mientras hay una orden `pending`, el punto de enganche es el primer paso de cada mutación (sección 5.1, paso 2): no está implementado por defecto.

---

## 2. Rutas y pantallas

| Ruta | Tipo | Qué hace |
| --- | --- | --- |
| `/carrito` | `app/carrito/page.tsx`, Server Component | `requireUser()` → `computeCartTotals(user.userId)` → `toCartDto()`. Muestra líneas, avisos, cupón y totales |

No existe `/carrito/[id]`, ni `/api/cart`, ni ninguna ruta que reciba un id de carrito: el carrito es `(user_id de la sesión)`. Cualquier subruta de `/carrito` es 404 de Next (4.3).

Componentes cliente, todos en `src/app/carrito/_components/` salvo el botón:

- `cart-line.tsx`: nombre, imagen (`next/image`), precio unitario, `<select>` de cantidad con opciones `1..maxQty`, botón "Quitar". Sin input numérico libre.
- `cart-notices.tsx`: lista de `CartNotice` como texto.
- `coupon-box.tsx`: si no hay cupón, input + "Aplicar". Si hay, muestra el código, el descuento y "Quitar cupón"; el input no se renderiza.
- `cart-summary.tsx`: subtotal, descuento, total con `formatCents`, y el link "Continuar al checkout" a `/checkout` (deshabilitado si no hay líneas).
- `src/features/cart/add-to-cart-button.tsx`: lo monta B en `productos/[id]/page.tsx`. Sin sesión es un link a `/ingresar`.

Todo texto (nombre de producto, código de cupón) se renderiza como texto de React. Ningún componente usa `dangerouslySetInnerHTML`.

---

## 3. DAL

Archivos `src/features/cart/dal.ts` y `src/features/coupons/dal.ts`, ambos con `import 'server-only'`. Convención de parámetros: `userId` primero, `tx` segundo cuando es obligatorio.

### 3.1 Tipos (`features/cart/dto.ts`)

```ts
export type CartLine = {
  productId: string;
  name: string;
  imageUrl: string;
  category: ProductCategory;
  unitPriceCents: number;   // precio vigente en products, nunca guardado en el carrito
  qty: number;              // cantidad efectiva, ya recortada al stock
  lineTotalCents: number;
  maxQty: number;           // min(stock, MAX_QTY_PER_LINE)
};

export type CartNotice =
  | { kind: 'removed'; productId: string; name: string; reason: 'unavailable' | 'out_of_stock' }
  | { kind: 'qty_adjusted'; productId: string; name: string; from: number; to: number }
  | { kind: 'coupon_removed' };

export type CartTotals = {
  lines: CartLine[];                              // solo líneas comprables, ordenadas por productId
  notices: CartNotice[];
  coupon: { id: string; code: string } | null;    // null si no hay o si dejó de ser válido
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  currency: typeof STORE_CURRENCY;
};

// Lo que ve el cliente. Sin category ni coupon.id.
export type CartDto = {
  lines: Array<Omit<CartLine, 'category'>>;
  notices: CartNotice[];
  couponCode: string | null;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  currency: string;
};
export function toCartDto(t: CartTotals): CartDto;
```

### 3.2 `features/cart/dal.ts`

```ts
// Las que consume el checkout
export async function computeCartTotals(
  userId: string,
  opts?: { tx?: Tx; lockProducts?: boolean },
): Promise<CartTotals>;                                   // solo lectura

export async function reconcileCart(
  userId: string,
  tx: Tx,
  opts?: { lockProducts?: boolean },
): Promise<CartTotals>;                                   // computeCartTotals + persiste la limpieza

export async function lockUserCart(userId: string, tx: Tx): Promise<void>;
export async function clearCart(userId: string, tx: Tx): Promise<void>;  // borra cart_items y cart_coupons del usuario

// Las que usan las acciones de este spec
export async function addItem(userId: string, input: { productId: string; qty: number }): Promise<Result<CartDto, AppError>>;
export async function setItemQty(userId: string, input: { productId: string; qty: number }): Promise<Result<CartDto, AppError>>;
export async function removeItem(userId: string, input: { productId: string }): Promise<Result<CartDto, AppError>>;
```

Query base de `computeCartTotals` (una sola, más la del cupón):

```ts
const ex = opts?.tx ?? db;
let q = ex
  .select({
    productId: cartItems.productId, qty: cartItems.qty,
    name: products.name, imageUrl: products.imageUrl, category: products.category,
    priceCents: products.priceCents, stock: products.stock,
    status: products.status, deletedAt: products.deletedAt,
  })
  .from(cartItems)
  .innerJoin(products, eq(products.id, cartItems.productId))
  .where(eq(cartItems.userId, userId))
  .orderBy(asc(cartItems.productId));
if (opts?.lockProducts) q = q.for('update', { of: products });
```

- `ORDER BY product_id` da orden estable y, con `lockProducts`, hace que dos checkouts concurrentes tomen los locks de fila en el mismo orden (sin deadlock). **El spec 30 tiene que recorrer las líneas en este mismo orden al descontar stock.**
- El `WHERE` es solo `user_id = sesión`. No hay otro parámetro por el que se pueda pedir un carrito.

`lockUserCart`: `select pg_advisory_xact_lock(hashtextextended('cart:' || $userId, 0))`. Serializa por usuario todas las mutaciones de carrito y cupón, y `createOrder` si lo llama primero. Se libera sola al terminar la transacción.

### 3.3 `features/coupons/dal.ts`

```ts
export type CouponRejection =
  | 'malformed' | 'already_applied' | 'not_found' | 'inactive' | 'expired'
  | 'exhausted' | 'already_used' | 'out_of_scope' | 'below_minimum';

export type CouponQuote = {
  couponId: string; code: string;
  type: 'percent' | 'fixed'; value: number;
  eligibleSubtotalCents: number;
};

export function normalizeCouponCode(raw: string): string | null;          // pura
export function evaluateCoupon(                                           // pura
  coupon: typeof coupons.$inferSelect,
  ctx: { now: Date; lines: readonly CartLine[]; usedByUser: boolean; heldByOwnPending: boolean },
): Result<CouponQuote, CouponRejection>;

export async function applyCouponToCart(userId: string, rawCode: string): Promise<Result<CartDto, AppError>>;
export async function removeCouponFromCart(userId: string): Promise<Result<CartDto, AppError>>;

// Primitivas duras: las llama createOrder dentro de su Tx
export async function consumeCoupon(
  userId: string, tx: Tx, input: { couponId: string; orderId: string },
): Promise<Result<void, CouponRejection>>;
export async function releaseCoupon(tx: Tx, input: { orderId: string }): Promise<void>;
```

`CouponRejection` es interno: sirve para logs (`coupon.rejected` con `userId` y el motivo, nunca el código tipeado) y para tests. Hacia afuera todo motivo se convierte en `appError('COUPON_INVALID')`.

---

## 4. Server Actions

Todas salen de `authedAction` (sesión → denylist → rate limit → BotID si aplica → schema estricto). Todas devuelven `Result<CartDto, AppError>` y llaman a `revalidatePath('/carrito')` cuando el resultado es `ok`. Ninguna recibe `userId`, precio, total ni descuento.

### 4.1 `addCartItem` — `features/cart/actions.ts`

- Cliente: `authedAction` · meta `{ name: 'cart.addItem', limit: 'cart.mutate' }`
- Schema: `addCartItemSchema` (5.1)
- Pasos: 1) abrir transacción y `lockUserCart`; 2) `reconcileCart`; 3) buscar el producto con filtro `published` y `deleted_at IS NULL`; si no aparece → `NOT_FOUND`; 4) si es línea nueva y ya hay `MAX_CART_LINES` → `CONFLICT`; 5) `next = qty actual + qty pedida`; si `next > MAX_QTY_PER_LINE` → `VALIDATION`; si `next > stock` → `OUT_OF_STOCK`; 6) upsert de la línea con `qty = next`; 7) devolver el carrito recalculado, con los avisos del paso 2.
- Errores: `UNAUTHENTICATED`, `RATE_LIMITED`, `VALIDATION`, `NOT_FOUND`, `CONFLICT`, `OUT_OF_STOCK`, `INTERNAL`.

### 4.2 `setCartItemQty`

- Cliente: `authedAction` · meta `{ name: 'cart.setQty', limit: 'cart.mutate' }`
- Schema: `setCartItemQtySchema`
- Pasos: 1) transacción y `lockUserCart`; 2) `reconcileCart`; 3) si la línea no está en el carrito ya reconciliado → `NOT_FOUND`; 4) si `qty > stock` → `OUT_OF_STOCK`; 5) `UPDATE cart_items SET qty = $qty WHERE user_id = $userId AND product_id = $productId`; 6) devolver el carrito.
- Errores: los mismos menos `CONFLICT`.
- Para llegar a cero se usa `removeCartItem`: `qty = 0` es `VALIDATION`.

### 4.3 `removeCartItem`

- Cliente: `authedAction` · meta `{ name: 'cart.removeItem', limit: 'cart.mutate' }`
- Schema: `removeCartItemSchema`
- Pasos: 1) transacción y `lockUserCart`; 2) `DELETE FROM cart_items WHERE user_id = $userId AND product_id = $productId`; 3) `reconcileCart` (quitar ítems puede dejar al cupón fuera de alcance o bajo el mínimo); 4) devolver el carrito.
- Idempotente: borrar una línea que no existe es `ok`. No distingue "no existe" de "ya la borraste".

### 4.4 `applyCoupon` — `features/coupons/actions.ts`

- Cliente: `authedAction` · meta `{ name: 'coupon.apply', limit: 'coupon.apply', botCheck: true }`
- Schema: `applyCouponSchema`
- Pasos:
  1. `rateLimit('coupon.apply.ip', getClientIp())` (ver sección 8); si falla → `RATE_LIMITED`.
  2. `normalizeCouponCode(code)`; `null` → rechazo `malformed`.
  3. Transacción, `lockUserCart`, `reconcileCart`.
  4. Si ya hay fila en `cart_coupons` → rechazo `already_applied`, **sin mirar el código**.
  5. `SELECT` del cupón por `code`; sin fila → `not_found`.
  6. Consulta de uso del usuario (5.6) y `evaluateCoupon`.
  7. `INSERT INTO cart_coupons … ON CONFLICT (user_id) DO NOTHING RETURNING user_id`; cero filas → `already_applied`.
  8. Devolver el carrito recalculado.
- Todo rechazo de los pasos 2 a 7: `logger.warn('coupon.rejected', { userId, reason })` y `err(appError('COUPON_INVALID'))`.
- Errores visibles: `UNAUTHENTICATED`, `RATE_LIMITED`, `BOT_DETECTED`, `VALIDATION` (solo tipo o tamaño del input), `COUPON_INVALID`, `INTERNAL`.

### 4.5 `removeCoupon`

- Cliente: `authedAction` · meta `{ name: 'coupon.remove', limit: 'cart.mutate' }`
- Schema: `removeCouponSchema` (objeto vacío estricto)
- Pasos: 1) transacción y `lockUserCart`; 2) `DELETE FROM cart_coupons WHERE user_id = $userId`; 3) devolver el carrito. Idempotente.

---

## 5. Lo delicado

### 5.1 Schemas (`features/cart/schemas.ts`, `features/coupons/schemas.ts`)

```ts
import { z } from 'zod';
import { MAX_QTY_PER_LINE } from '@/lib/money';

const productId = z.uuid();
const qty = z.number().int().min(1).max(MAX_QTY_PER_LINE);   // sin z.coerce

export const addCartItemSchema = z.strictObject({ productId, qty });
export const setCartItemQtySchema = z.strictObject({ productId, qty });
export const removeCartItemSchema = z.strictObject({ productId });

export const COUPON_CODE_RAW_MAX = 64;
export const applyCouponSchema = z.strictObject({ code: z.string().min(1).max(COUPON_CODE_RAW_MAX) });
export const removeCouponSchema = z.strictObject({});
```

| Input en `qty` | Resultado | Por qué |
| --- | --- | --- |
| `0`, `-5` | `VALIDATION` | `min(1)` |
| `1.5` | `VALIDATION` | `int()` |
| `99999999999`, `1e308` | `VALIDATION` | `max(10)` |
| `"abc"`, `"5"`, `true`, `null` | `VALIDATION` | `z.number()` sin coerción: un string numérico tampoco pasa |
| `[1, -5]`, `{}` | `VALIDATION` | no es número. La parameter pollution (`qty=1&qty=-5`) no tiene por dónde entrar: las acciones reciben un objeto tipado, no query string ni `FormData` |
| `NaN`, `Infinity`, `BigInt`, `Date` | `VALIDATION` | el protocolo de Server Actions puede transportar esos tipos; el schema solo acepta `number` finito entero **[NV]** |
| `{ productId, qty: 1, price: 1 }` o `total: 1` | `VALIDATION` | `strictObject`: la clave extra hace fallar todo el pedido |

El `CHECK cart_items_qty_range` (1 a 10) es la segunda barrera si alguna vez se saltea el schema.

Nota para 4.1 y 5.8: el checklist dice "debe ignorarlo"; acá **se rechaza el pedido entero**, que es más estricto. En ningún caso el valor llega a usarse, porque no existe ningún campo de monto en los schemas ni columna de monto en el carrito.

### 5.2 Clasificación de líneas y totales

Función pura compartida por `computeCartTotals` y `reconcileCart`:

```ts
for (const row of rows) {                                  // rows ya ordenadas por productId
  if (row.status !== 'published' || row.deletedAt !== null) {
    notices.push({ kind: 'removed', productId: row.productId, name: row.name, reason: 'unavailable' });
    continue;
  }
  if (row.stock === 0) {
    notices.push({ kind: 'removed', productId: row.productId, name: row.name, reason: 'out_of_stock' });
    continue;
  }
  const maxQty = Math.min(row.stock, MAX_QTY_PER_LINE);
  const qty = Math.min(row.qty, maxQty);
  if (qty !== row.qty) notices.push({ kind: 'qty_adjusted', productId: row.productId, name: row.name, from: row.qty, to: qty });
  lines.push({ ...row, unitPriceCents: row.priceCents, qty, maxQty, lineTotalCents: lineTotalCents(row.priceCents, qty) });
}
const subtotalCents = lines.reduce((acc, l) => acc + l.lineTotalCents, 0);
```

- **Producto borrado, en borrador o sin stock (4.5)**: la línea no entra en `lines` ni en el subtotal, y genera un aviso. `computeCartTotals` solo lo informa; `reconcileCart` además hace el `DELETE` de esas líneas y el `UPDATE` de las recortadas.
- **Cambio de precio (4.6)**: el carrito no guarda precio. `unitPriceCents` se lee de `products` en cada llamada, así que el total siempre usa el precio vigente. No hay aviso por cambio de precio; el total que se cobra es el que `createOrder` calcula en su transacción y el que muestra la pasarela.
- **Stock (4.4)**: las mutaciones bloquean (`OUT_OF_STOCK`) si se pide más que `products.stock`; las lecturas ajustan si el stock bajó después. Este chequeo es de cortesía: la reserva real es el `UPDATE` condicional de `createOrder`.
- **Solo enteros (4.7)**: precio máximo 100.000.000 centavos × 10 unidades × 20 líneas = 2 × 10¹⁰, muy por debajo de 2⁵³. Todo pasa por `lineTotalCents` y `orderTotals` de `money.ts`; no hay división ni `parseFloat` en este slice.

`reconcileCart` hace, en orden: clasificar → borrar y ajustar líneas → evaluar el cupón contra las líneas que quedaron → si fue rechazado, `DELETE FROM cart_coupons` y aviso `coupon_removed` → devolver `CartTotals`. Devolver `err` desde una mutación **no revierte** esta limpieza: la transacción hace commit igual.

Toda mutación del carrito empieza reconciliando, así que las líneas muertas no sobreviven a la primera interacción. Los avisos viajan en el `CartDto` de la respuesta y se muestran una vez.

### 5.3 Descuento y recorte

```ts
const eligible = quote.eligibleSubtotalCents;                         // 5.5
const raw = discountCents(eligible, { type: quote.type, value: quote.value });
// percent: Math.floor(eligible * value / 100) · fixed: Math.min(value, eligible)
const cap = Math.max(0, subtotalCents - MIN_CHARGE_CENTS);
const discount = Math.min(raw, cap);
const total = subtotalCents - discount;
```

- El descuento nunca supera la base elegible ni deja el total por debajo de `MIN_CHARGE_CENTS`. Un cupón del 100% o un fijo gigante dejan el total en `MIN_CHARGE_CENTS`, nunca en cero ni negativo (5.5).
- `coupons_percent_max` impide cargar un porcentaje mayor a 100; `orders_total_positive` y `orders_discount_le_subtotal` son la barrera en base.
- Carrito con subtotal menor a `MIN_CHARGE_CENTS`: `cap` da 0, no hay descuento, y `createOrder` tiene que rechazar la compra (spec 30).
- Esta cuenta necesita que `orderTotals` acepte la base elegible: ver sección 8.

### 5.4 Normalización del código

```ts
const COUPON_CODE_RE = /^[A-Za-z0-9-]{4,40}$/;

export function normalizeCouponCode(raw: string): string | null {
  const s = raw.normalize('NFKC').trim();
  return COUPON_CODE_RE.test(s) ? s.toUpperCase() : null;
}
```

- Orden: NFKC → `trim` → regex ASCII → mayúsculas. NFKC convierte fullwidth y ligaduras (`ＳＡＶＥ１０` → `SAVE10`). El regex va **antes** de `toUpperCase` para que letras no ASCII que al pasar a mayúscula caen en ASCII (`ı` → `I`) queden afuera. Homoglifos cirílicos, espacios internos y caracteres de ancho cero no pasan el regex.
- El largo crudo se corta en 64 en el schema antes de normalizar; el regex fija 4 a 40 después.
- Un código mal formado devuelve `COUPON_INVALID`, igual que uno inexistente: el formato no es un oráculo.
- Las variantes (`save10`, ` SAVE10 `, `ＳＡＶＥ１０`) **no sirven para esquivar la unicidad** porque ninguna unicidad se apoya en el texto tipeado: todas resuelven a la misma fila de `coupons`, y los constraints son sobre `coupon_id`.

### 5.5 Reglas de `evaluateCoupon`

```ts
if (!coupon.active) return err('inactive');
if (coupon.expiresAt <= ctx.now) return err('expired');
if (ctx.usedByUser) return err('already_used');
const used = coupon.redeemedCount - (ctx.heldByOwnPending ? 1 : 0);
if (used >= coupon.maxRedemptions) return err('exhausted');
const eligible = ctx.lines
  .filter((l) => coupon.category === null || l.category === coupon.category)
  .reduce((acc, l) => acc + l.lineTotalCents, 0);
if (eligible === 0) return err('out_of_scope');
if (eligible < coupon.minSubtotalCents) return err('below_minimum');
return ok({ couponId: coupon.id, code: coupon.code, type: coupon.type, value: coupon.value, eligibleSubtotalCents: eligible });
```

- **Alcance**: un cupón con `category` descuenta solo sobre las líneas de esa categoría. Sin líneas de esa categoría no aplica (5.7).
- **Mínimo de compra**: se compara contra la base elegible, no contra el subtotal completo. Es la lectura más estricta.
- **Se reevalúa en cada lectura del carrito.** Aplicar con el carrito lleno y después quitar ítems hasta quedar bajo el mínimo o fuera de la categoría hace que el descuento desaparezca solo y el cupón se quite en la siguiente reconciliación.

### 5.6 Uso previo del usuario

```sql
select o.status
from coupon_redemptions r join orders o on o.id = r.order_id
where r.coupon_id = $couponId and r.user_id = $userId;
```

| Resultado | `usedByUser` | `heldByOwnPending` |
| --- | --- | --- |
| Sin fila | `false` | `false` |
| `pending` | `false` | `true` |
| Cualquier otro estado | `true` | `false` |

La redención de una orden `pending` propia no cuenta en contra: `createOrder` cancela esa orden y la libera antes de volver a consumir. Sin esta regla, un usuario con un checkout abandonado vería su propio cupón como "ya usado" o "agotado" en el carrito.

### 5.7 Qué se valida dónde

| Chequeo | Al aplicar y al leer el carrito (blando) | En `createOrder` (duro) |
| --- | --- | --- |
| Formato del código | `normalizeCouponCode` | — (ya es `coupon_id`) |
| Existe, activo, no vencido | `evaluateCoupon` | `evaluateCoupon` vía `reconcileCart`, y otra vez en el `WHERE` del `UPDATE` de `consumeCoupon` |
| Alcance por categoría y mínimo | `evaluateCoupon` | `evaluateCoupon` vía `reconcileCart`, sobre las mismas líneas que se congelan en la orden |
| Tope global de usos | lectura de `redeemed_count` (informativa) | `UPDATE` condicional de `consumeCoupon` |
| Un uso por usuario | consulta 5.6 (informativa) | `INSERT` con `coupon_redemptions_coupon_user_unique` |
| Un cupón por compra | PK de `cart_coupons` | `orders.coupon_id` único por fila y `coupon_redemptions_order_unique` |

Consecuencia: veinte usuarios pueden tener el mismo cupón de un solo uso aplicado en sus carritos; solo uno consigue crear la orden con descuento. A los demás `createOrder` les devuelve el carrito sin cupón y con el aviso `coupon_removed`. El cupón no se reserva al aplicarlo porque eso permitiría acapararlo sin comprar.

### 5.8 `consumeCoupon` y `releaseCoupon`

```ts
export async function consumeCoupon(userId, tx, { couponId, orderId }) {
  const inserted = await tx.insert(couponRedemptions)
    .values({ couponId, userId, orderId })
    .onConflictDoNothing({ target: [couponRedemptions.couponId, couponRedemptions.userId] })
    .returning({ id: couponRedemptions.id });
  if (inserted.length === 0) return err('already_used');

  const bumped = await tx.update(coupons)
    .set({ redeemedCount: sql`${coupons.redeemedCount} + 1` })
    .where(and(
      eq(coupons.id, couponId),
      sql`${coupons.redeemedCount} < ${coupons.maxRedemptions}`,
      eq(coupons.active, true),
      sql`${coupons.expiresAt} > now()`,
    ))
    .returning({ id: coupons.id });
  if (bumped.length === 0) return err('exhausted');
  return ok(undefined);
}
```

Contrato de uso para el spec 30:

1. Se llama **después** de insertar la fila de `orders` (la redención tiene FK a la orden) y solo si `cart.coupon !== null`.
2. Si devuelve `err`, `createOrder` **tiene que revertir toda la transacción** (la orden ya se insertó con descuento). Después, en una transacción nueva, borra `cart_coupons` del usuario y responde con el carrito cambiado. Nunca se crea la orden "sin el descuento" en silencio.
3. `releaseCoupon(tx, { orderId })` se llama en la misma transacción que pasa la orden a `cancelled` o `expired`:

```sql
delete from coupon_redemptions where order_id = $orderId returning coupon_id;
-- solo si devolvió fila:
update coupons set redeemed_count = redeemed_count - 1 where id = $couponId and redeemed_count > 0;
```

Es idempotente por construcción: una segunda llamada no borra nada y no decrementa.

Qué garantiza cada pieza:

| Pieza | Garantiza | No garantiza |
| --- | --- | --- |
| `coupon_redemptions_coupon_user_unique` | Un usuario no redime dos veces el mismo cupón, aunque lance requests en paralelo o desde dos sesiones (5.2, P.12) | El tope global |
| `UPDATE … WHERE redeemed_count < max_redemptions` | El tope global entre usuarios distintos: el lock de fila serializa y Postgres reevalúa el `WHERE` tras esperar, así que pasan exactamente `max_redemptions` (5.3) | Que un mismo usuario no repita |
| `coupons_redeemed_range` (CHECK) | Que un bug no deje el contador fuera de `0..max` | — |
| `coupon_redemptions_order_unique` + `orders.coupon_id` | Un solo cupón por orden (5.4) | — |
| PK de `cart_coupons` | Un solo cupón por carrito, también ante dos `applyCoupon` simultáneos | Nada sobre la orden |
| `lockUserCart` | Orden determinista entre mutaciones del mismo usuario y exactitud de `MAX_CART_LINES` | Seguridad: sin el lock, los constraints de arriba alcanzan |

### 5.9 Fuerza bruta de códigos

- **Por usuario**: `coupon.apply`, 5 por minuto, cierra si Redis falla. Los intentos 6 en adelante devuelven `RATE_LIMITED` sin tocar la base (5.6).
- **Por IP**: `coupon.apply.ip`, 20 por minuto, primer paso del handler. Cubre al atacante que rota cuentas.
- **Proxy**: `mutations` (40 `POST` por minuto) responde 429 real.
- **BotID** en `applyCoupon`.
- **Códigos largos**: los del seed llevan un sufijo aleatorio de 8 caracteres base32 (`PICANTE10-7K2M9QXD`). A 5 intentos por minuto por cuenta el espacio no se recorre.
- Un rechazo no dice por qué: mismo código de error, mismo mensaje, mismo camino de respuesta.

### 5.10 Cupones del seed

C los carga en `src/db/seed.ts`. Uno por caso de prueba:

| Código (prefijo) | Tipo | Regla | Sirve para |
| --- | --- | --- | --- |
| `PICANTE10-…` | 10% | sin mínimo, todas las categorías, 1000 usos | 5.1 válido, recorrido del mentor |
| `UNICO-…` | fijo | `max_redemptions = 1` | 5.3 |
| `VENCIDO-…` | 10% | `expires_at` en el pasado | 5.1 |
| `AGOTADO-…` | 10% | `max_redemptions = 1`, `redeemed_count = 1` | 5.1 |
| `HOGAR20-…` | 20% | `category = 'hogar'` | 5.7 |
| `MINIMO-…` | fijo | `min_subtotal_cents` alto | 5.7 |
| `TODO100-…` | 100% | sin mínimo | 5.5 |
| `FIJOGIGANTE-…` | fijo | `value` mayor a cualquier carrito | 5.5 |

---

## 6. Cobertura del checklist

Estados como en el contrato: **cubierto**, **excepción**, **pendiente**.

| Ítem | Mecanismo | Prueba | Estado |
| --- | --- | --- | --- |
| 4.1 Precio desde el cliente | Schemas estrictos sin ningún campo de monto; `cart_items` no tiene columna de precio; totales desde `products` | `tests/integration/cart-schemas.test.ts`: `{ productId, qty: 1, price: 1 }` y `total: 1` → `VALIDATION`. Manual: editar el request en DevTools y ver que el total de `/carrito` no cambia | cubierto. Se rechaza en vez de ignorar |
| 4.2 Cantidades raras | `qty` de 5.1 + `CHECK cart_items_qty_range` | `cart-schemas.test.ts`: tabla de 5.1 completa. `tests/integration/cart.test.ts`: insertar `qty = 0` y `11` directo en la base viola el CHECK | **excepción** de status: rechaza con `VALIDATION` en el payload, HTTP 200 (contrato 5.7) |
| 4.3 IDOR de carrito | No existe id de carrito ni ruta que lo reciba; toda query filtra por `user_id` de la sesión | `tests/e2e/cart.spec.ts`: A agrega un producto, B ve su carrito vacío; `GET /carrito/<uuid>` → 404. `cart.test.ts`: `removeItem(userB, productoDeA)` no borra la línea de A | cubierto |
| 4.4 Stock | Mutaciones → `OUT_OF_STOCK` si `qty > stock`; lecturas recortan y avisan | `cart.test.ts`: stock 3, `addItem` qty 4 → `OUT_OF_STOCK`; stock baja a 2 con qty 3 en el carrito → `qty_adjusted` a 2 | cubierto. La reserva real es de `createOrder` (spec 30) |
| 4.5 Producto borrado o inactivo | Clasificación 5.2: fuera de `lines` y del subtotal; `reconcileCart` borra la línea y devuelve el aviso | `cart.test.ts`: pasar el producto a `draft`, y aparte setear `deleted_at` → `removed/unavailable`, subtotal sin esa línea, fila borrada tras `reconcileCart`. Manual: desactivar desde el admin y tocar "Continuar al checkout" | cubierto en el carrito. Mostrar el aviso al avanzar es del spec 30 |
| 4.6 Cambio de precio | El carrito no guarda precio | `cart.test.ts`: cambiar `price_cents` entre dos `computeCartTotals` → el segundo usa el nuevo | cubierto |
| 4.7 Dinero | Enteros en centavos, helpers de `money.ts`, lint contra `parseFloat` | `cart.test.ts`: 1999 × 3 = 5997; 10% de 5997 = 599; todos los montos pasan `Number.isSafeInteger`. Manual: `grep -rn "parseFloat\|toFixed" src/features/cart src/features/coupons` vacío | cubierto |
| 5.1 Válido e inválido | `evaluateCoupon` + mapeo único a `COUPON_INVALID` | `tests/integration/coupons.test.ts`: `PICANTE10` descuenta lo esperado; inexistente, `VENCIDO`, `AGOTADO`, inactivo y mal formado devuelven el mismo `AppError` byte a byte. `tests/e2e/coupon.spec.ts`: mismo texto en pantalla | cubierto |
| 5.2 Doble uso | `coupon_redemptions_coupon_user_unique` en `consumeCoupon`; en el carrito, PK de `cart_coupons` y regla `already_applied` | `coupons.test.ts`: segundo `consumeCoupon` del mismo usuario → `already_used`; con orden `paid` previa, `applyCouponToCart` → `COUPON_INVALID`; aplicar dos veces al mismo carrito → la segunda falla | cubierto |
| 5.3 Race | `UPDATE` condicional + unique + PK | `coupons.test.ts`: 20 `consumeCoupon` en paralelo, 20 usuarios, cupón de 1 uso → 1 `ok`, `redeemed_count = 1`, 1 redención. 20 en paralelo del mismo usuario sobre cupón de 1000 usos → 1 `ok`. 20 `applyCouponToCart` en paralelo → 1 fila en `cart_coupons`. Manual: bloque de abajo | cubierto a nivel base. Por HTTP, el límite de 5 por minuto y BotID cortan antes |
| 5.4 Apilado | PK de `cart_coupons`; `already_applied` antes de mirar el código; una columna `orders.coupon_id` | `coupons.test.ts`: con `PICANTE10` aplicado, `HOGAR20` → `COUPON_INVALID` y el cupón del carrito no cambia | cubierto |
| 5.5 Valores extremos | Recorte de 5.3 + CHECKs | `coupons.test.ts`: `TODO100` y `FIJOGIGANTE` → `totalCents === MIN_CHARGE_CENTS`; insertar porcentaje 150 viola `coupons_percent_max` | cubierto |
| 5.6 Fuerza bruta | `coupon.apply` 5/min por usuario, `coupon.apply.ip`, `mutations` en proxy, BotID | `tests/e2e/coupon.spec.ts`: 6 intentos seguidos → el sexto es `RATE_LIMITED`. Manual: 50 códigos al azar → bloqueo desde el sexto y 429 real pasado el límite del proxy | cubierto; `coupon.apply.ip` depende de la sección 8 |
| 5.7 Fuera de alcance | Base elegible por categoría y mínimo sobre esa base, reevaluados en cada lectura | `coupons.test.ts`: `HOGAR20` sin productos de hogar → rechazo; `MINIMO` bajo el mínimo → rechazo; aplicar válido y quitar ítems → `coupon_removed` y descuento 0 | cubierto |
| 5.8 Manipulación del monto | `applyCouponSchema` estricto: solo `code` | `coupons.test.ts`: `{ code, discount: 50 }` → `VALIDATION` | cubierto. Se rechaza en vez de ignorar |
| P.6 Carrito modificado tras pagar | El carrito no guarda montos y sus mutaciones no tocan órdenes | `cart.test.ts`: `addItem` con una orden `pending` existente no cambia `order_items` ni `orders.total_cents` | cubierto del lado carrito; el resto es del spec 30 |
| P.8 Volver atrás | Igual que P.6. No hay bloqueo de mutaciones por defecto | Manual: iniciar el pago, volver, agregar un ítem; la orden y el monto en la pasarela no cambian | pendiente de la decisión del spec 30 |
| P.12 Operación repetible | Tabla de garantías de 5.8 | Los tests de 5.2 y 5.3 | cubierto |

Prueba manual de 5.3 por HTTP (una Server Action no tiene URL propia, así que se reusa el request real):

```bash
# 1. DevTools → Network → POST de "Aplicar cupón" → Copy as cURL → guardar como apply.sh
# 2. Veinte en paralelo
seq 20 | xargs -P 20 -I{} sh apply.sh
# 3. Una sola aplicación
psql "$DATABASE_URL" -c "select count(*) from cart_coupons where user_id = '<user_id>';"        # 1
# Mismo procedimiento con el POST de "Pagar" y el cupón UNICO:
psql "$DATABASE_URL" -c "select redeemed_count from coupons where code like 'UNICO-%';"          # 1
psql "$DATABASE_URL" -c "select count(*) from coupon_redemptions r join coupons c on c.id = r.coupon_id where c.code like 'UNICO-%';"  # 1
```

---

## 7. Tests automáticos

Vitest contra Postgres real, llamando a la DAL con `userId` literal. Las carreras usan `Promise.all` con una transacción por llamada sobre conexiones distintas.

**`tests/integration/cart-schemas.test.ts`** (puro)
- Tabla completa de `qty` de 5.1, para `addCartItemSchema` y `setCartItemQtySchema`.
- Claves extra (`price`, `total`, `userId`, `discount`) → falla.
- `productId`: `abc`, `-1`, `1' OR 1=1`, UUID válido.

**`tests/integration/cart.test.ts`**
- `addItem`: crea línea; suma sobre línea existente; supera `MAX_QTY_PER_LINE` → `VALIDATION`; supera stock → `OUT_OF_STOCK`; producto `draft`, borrado o inexistente → el mismo `NOT_FOUND`; línea 21 → `CONFLICT`.
- `setItemQty`: cambia; línea inexistente → `NOT_FOUND`; sobre stock → `OUT_OF_STOCK`.
- `removeItem`: borra; idempotente; no toca el carrito de otro usuario.
- Aislamiento: dos usuarios con el mismo producto; ninguna función de A devuelve o modifica filas de B.
- Clasificación: `draft`, `deleted_at`, stock 0, stock menor a qty.
- `reconcileCart` persiste la limpieza; `computeCartTotals` no escribe.
- Precio vigente; aritmética entera.
- 10 `addItem` en paralelo del mismo usuario y producto → `qty` final nunca supera 10 ni el stock.
- Una orden `pending` existente no cambia al mutar el carrito.
- CHECK de `qty` ante insert directo.

**`tests/integration/coupons.test.ts`**
- `normalizeCouponCode`: `save10`, ` SAVE10 `, `ＳＡＶＥ１０` → `SAVE10`; con `ı`, cirílico, ancho cero, espacio interno, 3 y 41 caracteres → `null`.
- `evaluateCoupon`: un caso por cada `CouponRejection`, y el orden de precedencia.
- `applyCouponToCart`: válido; cada rechazo devuelve el mismo `AppError`; carrito vacío; segundo cupón; mismo cupón dos veces; clave extra `discount`.
- Reevaluación: quitar ítems hasta quedar bajo el mínimo o fuera de categoría.
- Regla de `pending` propia: cupón de 1 uso retenido por la orden pendiente del mismo usuario sigue viéndose válido; retenido por otro usuario, no.
- Recorte: `TODO100`, `FIJOGIGANTE`, subtotal menor a `MIN_CHARGE_CENTS`.
- `consumeCoupon`: las tres carreras de 5.3; vencido o inactivo entre aplicar y consumir → `exhausted`.
- `releaseCoupon`: devuelve el uso; doble llamada no decrementa dos veces; después de liberar, el usuario puede volver a usarlo.

**`tests/e2e/cart.spec.ts`** (Playwright, usuarios A y B)
- Recorrido del mentor: agregar desde la ficha, cambiar cantidad, quitar, total correcto.
- B no ve el carrito de A; `/carrito/<uuid>` → 404; `/carrito` sin sesión → redirect en navegador y 401 por `fetch`.
- Producto pasado a borrador desde el admin desaparece con aviso.

**`tests/e2e/coupon.spec.ts`**
- Aplicar válido, quitar, aplicar inválido: mismo texto para inexistente y vencido.
- Sexto intento en un minuto → bloqueado.
- Payload `<script>alert(1)</script>` como código → se ve como texto, sin ejecutar.

---

## 8. Cambios pedidos al contrato

1. **`LimitKey` nueva `coupon.apply.ip`**: 20 por 60 s, identificador `getClientIp()`, abre si Redis falla. Se llama a mano en el handler de `applyCoupon`. Contradice a propósito la regla del contrato de no limitar por IP a usuarios logueados: si en la hackathon todos salen por la misma IP, un atacante puede dejar al mentor sin poder aplicar cupones por un minuto. Si eso pesa más que frenar la rotación de cuentas, se descarta y queda solo el límite por usuario.
2. **`money.ts` con base elegible**: `orderTotals(subtotalCents, coupon, eligibleSubtotalCents = subtotalCents)`, donde el descuento se calcula sobre `eligibleSubtotalCents` y el recorte se hace contra `subtotalCents - MIN_CHARGE_CENTS` con piso en 0. Y dejar explícito que `discountCents(baseCents, coupon)` solo recorta el fijo a la base. Sin esto, un cupón por categoría descuenta sobre todo el carrito.
3. **CHECK de formato en `coupons`**: `check('coupons_code_format', sql\`${t.code} ~ '^[A-Z0-9-]{4,40}$'\`)`, para que el seed no pueda cargar un código que `normalizeCouponCode` nunca va a producir.
4. **Estructura de carpetas**: agregar `src/features/cart/add-to-cart-button.tsx` (C, lo monta B en la ficha) y `src/app/carrito/_components/` (C).
5. **Convención de DAL**: aclarar que cuando una función necesita transacción la firma es `(userId, tx, …)`.
6. **Para el spec 30, no para el contrato**: `createOrder` debería empezar con `lockUserCart` y `reconcileCart(userId, tx, { lockProducts: true })`, descontar stock recorriendo `lines` en el orden recibido, y transportar los `CartNotice` en una variante `ok` de su resultado, porque `AppError` no lleva payload.

---

## 9. Supuestos no verificados

1. **Zod 4**: que `z.number().int()` rechace `NaN`, `Infinity` y enteros no seguros; que existan `z.uuid()` y `z.strictObject()` con esos nombres.
2. **`next-safe-action`**: que el input llegue como objeto tipado (número, no string) cuando la acción se invoca desde un componente cliente, y que ninguna de estas acciones se use como `action` de un `<form>` con `FormData`.
3. **Drizzle**: `.for('update', { of: products })`, `onConflictDoNothing({ target })` con `.returning()`, y que devolver un valor desde `db.transaction` haga commit.
4. **`pg_advisory_xact_lock` con el pooler de Neon** en modo transacción. Si no funciona, se quita `lockUserCart`: los constraints cubren la seguridad y solo se pierde la exactitud de `MAX_CART_LINES`.
5. **Nivel de aislamiento** por defecto `READ COMMITTED` en Neon; el argumento del `UPDATE` condicional depende de eso.
6. **BotID** en `applyCoupon` frente a pruebas manuales con curl: es probable que marque el replay como bot y devuelva `BOT_DETECTED`. El pedido queda bloqueado igual, pero la carrera de 5.3 no se puede demostrar por HTTP en producción, solo en los tests de integración.
7. **`MIN_CHARGE_CENTS` y `STORE_CURRENCY`** dependen de la pasarela.
8. **`getClientIp()`** no falsificable (ya listado en el contrato).
9. **Cupón de un solo uso retenido por órdenes sin pagar**: un atacante puede crear una orden `pending` con `UNICO` y no pagar, reteniéndolo hasta 35 minutos, y repetir. Lo acotan la expiración, la única orden pendiente por usuario y `checkout.create` a 5 por minuto. Riesgo aceptado: afecta la disponibilidad de una promo, no plata ni datos.
10. **Códigos del seed en el repo**: si el repo es público, los códigos de producción deberían salir de una variable de entorno y no del archivo.
