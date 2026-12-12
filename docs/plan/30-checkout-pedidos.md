# 30 · Checkout y pedidos

Funciones 6 (checkout con pago en sandbox) y 7 (mis pedidos). Dueño: persona C.

Usa el contrato de [`00-fundaciones.md`](./00-fundaciones.md) tal cual: tablas, helpers, clientes de acción, claves de rate limit y constantes de `money.ts`. Los ítems del checklist se citan por número según [`docs/security/checklist.md`](../security/checklist.md). **[NV]** marca lo no verificado (lista en la sección 13).

Idea central, sacada de los papers: **el cliente no manda ningún valor al checkout**. La acción de pagar no tiene input, la orden se arma entera desde la base, y lo único que la lleva a `paid` es un evento de la pasarela verificado contra la orden guardada.

---

## 1. Alcance y criterio de aceptación

| Función | Criterio del mentor | Qué entra | Qué no existe |
| --- | --- | --- | --- |
| 6. Checkout | Compra completa con la pasarela definida; la orden pasa a "pagada" solo con confirmación del lado del servidor | `createOrder`, sesión de pago hospedada, webhook, expiración y liberación, página de retorno | Formulario de tarjeta propio, endpoint de "confirmar pago", atajo de test o de admin para marcar `paid`, reembolsos desde la app |
| 7. Mis pedidos | Cada cliente ve solo sus propios pedidos | Lista y detalle, solo lectura | Cancelar, editar o reembolsar un pedido desde la UI o por acción (7.4: no hay nada que atacar) |

Frontera con [`20-carrito-cupon.md`](./20-carrito-cupon.md): ese spec es dueño de `cart_items`, `cart_coupons`, de aplicar el cupón al carrito y de mostrar totales. Este spec es el **único** que escribe en `orders`, `order_items`, `coupon_redemptions`, `payment_events`, `coupons.redeemed_count` y que descuenta o devuelve `products.stock`.

---

## 2. Máquina de estados de la orden

Estados: `pending`, `paid`, `cancelled`, `expired` (enum `order_status` del contrato). Los tres últimos son terminales.

| Transición | Quién la dispara | Efecto colateral |
| --- | --- | --- |
| (nada) → `pending` | `createOrder` | Reserva stock, consume cupón, congela ítems, total, moneda y dirección |
| `pending` → `paid` | **Solo** `applyPayment` dentro del handler del webhook | Guarda `provider_payment_id`; limpia del carrito las líneas compradas. No toca stock ni cupón |
| `pending` → `cancelled` | `createOrder` del mismo usuario, cuando el carrito cambió y la sesión de la pasarela ya está confirmada como vencida | Devuelve stock y cupón |
| `pending` → `expired` | `sweepExpiredOrders` (por reloj) o el evento de sesión vencida de la pasarela | Devuelve stock y cupón |

No existe ninguna otra transición ni ningún otro lugar del código que escriba `orders.status`.

SQL exacto (el estado de origen siempre va en el `WHERE`; cero filas = no-op, nunca error):

```sql
-- pending → paid (solo webhook.ts)
UPDATE orders
   SET status = 'paid', paid_at = now(), provider_payment_id = $2
 WHERE id = $1 AND status = 'pending'
RETURNING id;

-- pending → cancelled | expired (solo releaseOrders, en create-order.ts)
UPDATE orders
   SET status = $2, closed_at = now()
 WHERE id = ANY($1) AND status = 'pending'
RETURNING id;          -- solo las filas devueltas liberan stock y cupón
```

Como `paid` y `expired` compiten por la misma fila con `status = 'pending'` en el `WHERE`, gana una sola: o se acredita o se libera el stock, nunca las dos (6.5, 6.6).

Defensa en profundidad pedida al contrato (sección 12): un trigger `BEFORE UPDATE ON orders` que rechace cualquier cambio de `status` cuyo origen no sea `pending`, y cualquier cambio de `user_id`, `currency`, `subtotal_cents`, `discount_cents`, `total_cents`, `coupon_id` o `shipping_address`; y otro que prohíba `UPDATE`/`DELETE` en `order_items`. Así un bug futuro tampoco puede romper 6.6 ni P.6.

---

## 3. Invariante de pago (I.1–I.4)

Se verifica en `applyPayment(tx, c)` (`features/checkout/webhook.ts`), **en este orden**, dentro de una única transacción. `c` es la `PaymentConfirmation` normalizada que devuelve la pasarela después de verificar la firma (sección 7).

```
applyPayment(tx, c): Promise<WebhookOutcome>

 0. Idempotencia (I.3, P.5)
    INSERT INTO payment_events (event_id, provider, event_type)
    VALUES (c.eventId, c.provider, c.eventType)
    ON CONFLICT (event_id) DO NOTHING RETURNING event_id;
    sin fila → return 'duplicate'

 1. I.2 · el pago se movió
    c.paid !== true → return 'not_paid'            (evento registrado, sin cambios)

 2. I.1 · la orden existe en nuestra base
    Stripe:        SELECT … FROM orders
                    WHERE provider = 'stripe' AND provider_session_id = c.providerSessionId
                    FOR UPDATE;
                   además c.orderRef === order.id  (client_reference_id; si difiere → 'order_mismatch')
    Mercado Pago:  c.orderRef no es UUID (z.uuid) → 'order_not_found'
                   SELECT … FROM orders
                    WHERE provider = 'mercadopago' AND id = c.orderRef
                    FOR UPDATE;
    sin fila → return 'order_not_found'

 3. I.2 · a nuestra cuenta (P.3)
    Mercado Pago:  c.accountId !== env.PAYMENT_ACCOUNT_ID → 'wrong_account'
    Stripe:        c.livemode !== false → 'wrong_account'
                   (la cuenta la prueba el secreto del endpoint; ver 7.2)

 4. I.4 · monto y moneda (P.1, P.2)
    c.currency    !== order.currency    → 'currency_mismatch'
    c.amountCents !== order.totalCents  → 'amount_mismatch'
    (comparación de enteros; nunca se lee el carrito ni se recalcula nada)

 5. I.3 · este pago, esta orden, una sola vez (P.4)
    order.status === 'paid' && order.providerPaymentId === c.providerPaymentId → 'already_applied'
    order.status !== 'pending' → 'order_not_pending'          (pago huérfano, sección 8.3)
    EXISTS (SELECT 1 FROM orders WHERE provider_payment_id = c.providerPaymentId) → 'payment_reused'
    UPDATE pending → paid (SQL de la sección 2); cero filas → 'order_not_pending'

 6. Cierre
    UPDATE payment_events SET order_id = order.id WHERE event_id = c.eventId;
    DELETE FROM cart_items
     WHERE user_id = order.userId
       AND product_id IN (SELECT product_id FROM order_items WHERE order_id = order.id);
    DELETE FROM cart_coupons WHERE user_id = order.userId AND coupon_id = order.couponId;
    return 'applied'
```

Reglas:

- Cualquier excepción dentro de la transacción hace rollback **incluido el `payment_events`**, y el handler responde 500 para que la pasarela reintente. Un evento solo queda como procesado si su resultado se confirmó.
- Los rechazos de negocio (`amount_mismatch`, `wrong_account`, etc.) sí se confirman: el evento es auténtico y reintentarlo no cambia nada.
- El índice único `orders_provider_payment_unique` es la última barrera de P.4: si dos transacciones intentan el mismo `provider_payment_id` a la vez, una falla con 23505, se hace rollback, la pasarela reintenta y el paso 5 la descarta como `payment_reused`.
- El paso 6 borra solo las líneas del carrito que están en la orden. Lo que el usuario agregó después de iniciar el pago queda en el carrito y **no** entra en la orden pagada (P.6).
- La orden se identifica por un dato que viene dentro del evento firmado (Stripe: id de sesión guardado al crearla; Mercado Pago: `external_reference` del pago consultado del lado del servidor). Nunca por cookie, query string ni body sin firmar (P.9).

---

## 4. Rutas y pantallas

| Ruta | Tipo | Guard | Qué hace |
| --- | --- | --- | --- |
| `/checkout` | página | `requireUser()` | Resumen del carrito (`computeCartTotals`), dirección del perfil como texto y botón "Pagar". Sin perfil: link a `/perfil`. El botón es un `<form>` que dispara `startCheckoutAction`; con la respuesta el cliente hace `window.location.assign(checkoutUrl)` |
| `/checkout/retorno?pedido=<uuid>` | página | `requireUser()` | **Solo lectura.** Valida el UUID, llama `getOrderForUser(userId, id)` y muestra el estado real: `pending` → "Estamos confirmando tu pago" con refresco; `paid` → confirmación y link al detalle; `cancelled`/`expired` → "El pago no se completó". Sin fila → `notFound()` |
| `/pedidos` | página | `requireUser()` | Lista paginada de pedidos del usuario |
| `/pedidos/[id]` | página | `requireUser()` | Detalle: ítems, totales, dirección y estado, todo desde la foto de la orden |
| `POST /api/webhooks/pagos` | route handler | firma | Sección 7 |

Detalles que importan:

- `/checkout/retorno` **no escribe nada**. Ignora todo query param salvo `pedido`, incluidos los que agrega la pasarela (`payment_id`, `status`, `collection_status`, `session_id`). Abrirla sin pagar deja la orden en `pending` (6.1, P.7, R.2).
- El refresco de `pending` es un componente cliente mínimo que llama `router.refresh()` cada 3 s, hasta 20 veces. Es un `GET` más; no hay endpoint de estado.
- Las URLs de retorno se arman en el servidor con `env.APP_URL` (contrato 7.6), nunca con el header `Host`.
- Antes de devolver `checkoutUrl`, el servidor verifica que sea `https:` y que el host esté en la allowlist del proveedor (`checkout.stripe.com`; `www.mercadopago.com.ar` y `sandbox.mercadopago.com.ar` **[NV]**). Si no, `INTERNAL`.
- El HTML y el JS del checkout no llevan ninguna clave, firma ni id de la pasarela: no hay nada firmado visible para el cliente (P.10).
- `/checkout`, `/checkout/retorno` y `/pedidos` disparan `after(() => sweepExpiredOrders())` (sección 8).

---

## 5. DAL y Server Actions

### 5.1 `features/checkout/actions.ts`

Una sola acción en todo el slice.

| | |
| --- | --- |
| Nombre | `startCheckoutAction` |
| Cliente | `authedAction` |
| Metadata | `{ name: 'checkout.create', limit: 'checkout.create', botCheck: true }` |
| Schema | `startCheckoutSchema = z.strictObject({})`. Cualquier clave (`total`, `price`, `orderId`, `amount`, `currency`, `userId`) hace fallar la validación |
| Pasos | 1. `startCheckout(ctx.user.userId)`. 2. Devuelve `Result<{ checkoutUrl: string }, AppError>` |
| Errores | `PROFILE_REQUIRED`, `CART_CHANGED`, `OUT_OF_STOCK`, `COUPON_INVALID`, `VALIDATION` (total bajo el mínimo de la pasarela), `CONFLICT` (hay un pago en curso), `INTERNAL` (pasarela caída), más los de la cadena: `UNAUTHENTICATED`, `RATE_LIMITED`, `BOT_DETECTED` |

### 5.2 `features/checkout/create-order.ts` (`server-only`, importa `db`)

| Función | Firma | Qué hace |
| --- | --- | --- |
| `startCheckout` | `(userId: string) => Promise<Result<{ checkoutUrl: string }, AppError>>` | Orquesta: sweep, `createOrder`, vencer sesión vieja si hace falta, crear o recuperar sesión. Sección 6.3 |
| `createOrder` | `(userId: string, opts?: { sessionExpiredFor?: string }) => Promise<Result<CreateOrderOutcome, AppError>>` | La transacción. Sección 6.2 |
| `releaseOrders` | `(tx: Tx, orderIds: string[], to: 'cancelled' \| 'expired') => Promise<string[]>` | Transición + devolución de stock y cupón. Sección 8.1 |
| `sweepExpiredOrders` | `() => Promise<void>` | Transacción propia que vence órdenes por reloj. Sección 8.2 |

```ts
type CreateOrderOutcome =
  | { kind: 'ready'; orderId: string; reused: boolean }
  | { kind: 'needs_session_expiry'; orderId: string; providerSessionId: string };
```

### 5.3 `features/checkout/payment-provider.ts` (`server-only`)

Interfaz agnóstica. Las dos implementaciones viven en `features/checkout/gateways/stripe.ts` y `gateways/mercadopago.ts`; `getPaymentGateway()` elige por `env.PAYMENT_PROVIDER`. Son los únicos archivos que importan el SDK de la pasarela.

```ts
export type GatewayError = { code: 'GATEWAY_UNAVAILABLE' | 'GATEWAY_REJECTED' };
export type WebhookRejection = 'MISSING_SIGNATURE' | 'BAD_SIGNATURE' | 'MALFORMED';
export type SessionState = 'open' | 'expired' | 'complete';   // complete = pagada o con pago en curso

export type OrderForPayment = { orderId: string; totalCents: number; currency: string; sessionExpiresAt: Date };

export type PaymentConfirmation = {
  provider: 'stripe' | 'mercadopago';
  eventId: string;                 // PK de payment_events
  eventType: string;
  paid: boolean;                   // la pasarela dice que la plata se movió
  providerSessionId: string | null;
  providerPaymentId: string;
  orderRef: string | null;         // client_reference_id / external_reference, sin validar
  amountCents: number;
  currency: string;                // ISO 4217 en mayúsculas
  accountId: string | null;        // cuenta destino, cuando la pasarela la informa
  livemode: boolean;
};

export type WebhookEvent =
  | { kind: 'payment'; confirmation: PaymentConfirmation }
  | { kind: 'session_expired'; provider: 'stripe' | 'mercadopago'; eventId: string; eventType: string; providerSessionId: string }
  | { kind: 'ignored'; eventType: string };

export interface PaymentGateway {
  readonly provider: 'stripe' | 'mercadopago';
  createSession(order: OrderForPayment): Promise<Result<{ providerSessionId: string; checkoutUrl: string }, GatewayError>>;
  getSession(providerSessionId: string, orderId: string): Promise<Result<{ state: SessionState; checkoutUrl: string | null }, GatewayError>>;
  expireSession(providerSessionId: string, orderId: string): Promise<Result<{ state: 'expired' | 'complete' }, GatewayError>>;
  /** Criptografía local con el secreto de env. Sin red. No lee nada del request para decidir contra qué verificar. */
  verifyWebhook(input: { rawBody: string; headers: Headers; url: URL }): Result<VerifiedNotification, WebhookRejection>;
  /** Stripe: mapea el evento ya firmado, sin red. Mercado Pago: consulta el pago del lado del servidor. */
  resolveNotification(n: VerifiedNotification): Promise<Result<WebhookEvent, GatewayError>>;
}
```

- `OrderForPayment` no lleva ítems, mail ni dirección: a la pasarela va **una línea** ("Pedido `<8 chars del id>`", cantidad 1) con `order.totalCents` y `order.currency`, leídos de la orden guardada. No hay forma de que el monto cobrado difiera del total congelado, y no hay que mapear descuentos (R.1).
- `verifyWebhook` y `resolveNotification` están separados para que los tests de integración ejerzan la verificación de firma real, sin red, y solo se reemplace el cliente HTTP de la pasarela.
- Todo error del SDK se captura en el adaptador y se convierte a `GatewayError`. Nada del mensaje de la pasarela llega al usuario.

### 5.4 `features/checkout/webhook.ts` (`server-only`, importa `db`)

| Función | Firma |
| --- | --- |
| `handlePaymentWebhook` | `(input: { rawBody: string; headers: Headers; url: URL }) => Promise<{ status: 200 \| 400 \| 500 \| 503; outcome: WebhookOutcome }>` |
| `applyPayment` | `(tx: Tx, c: PaymentConfirmation) => Promise<WebhookOutcome>` (sección 3) |
| `applySessionExpired` | `(tx: Tx, e: { provider; eventId; eventType; providerSessionId }) => Promise<WebhookOutcome>` |

```ts
type WebhookOutcome =
  | 'applied' | 'already_applied' | 'duplicate' | 'ignored' | 'not_paid' | 'session_expired_applied'
  | 'bad_signature' | 'order_not_found' | 'order_mismatch' | 'wrong_account'
  | 'amount_mismatch' | 'currency_mismatch' | 'order_not_pending' | 'payment_reused' | 'gateway_unavailable';
```

### 5.5 `features/orders/dal.ts` y `dto.ts` (`server-only`)

| Función | Firma | Query |
| --- | --- | --- |
| `listOrdersForUser` | `(userId: string, page: number) => Promise<{ orders: OrderSummaryDto[]; hasNext: boolean }>` | `WHERE user_id = $1 ORDER BY created_at DESC LIMIT 21 OFFSET ($2 - 1) * 20` |
| `getOrderForUser` | `(userId: string, orderId: string) => Promise<OrderDetailDto \| null>` | `WHERE id = $2 AND user_id = $1`, más sus `order_items` |

```ts
type OrderStatusView = 'pending' | 'paid' | 'cancelled' | 'expired';

type OrderSummaryDto = {
  id: string; createdAt: string; status: OrderStatusView;
  totalCents: number; currency: string; itemCount: number;
};

type OrderDetailDto = OrderSummaryDto & {
  paidAt: string | null;
  subtotalCents: number; discountCents: number;
  shippingAddress: ShippingAddress;
  items: { productName: string; unitPriceCents: number; qty: number; lineTotalCents: number }[];
};
```

- Los DTOs no exponen `userId`, `providerSessionId`, `providerPaymentId`, `couponId` ni `provider`.
- `status` de vista: una orden `pending` con `expires_at <= now()` se muestra como `expired`. Es solo presentación; la lectura no escribe.
- El detalle usa únicamente la foto (`order_items.product_name`, `unit_price_cents`). No hace join con `products`, así que un producto con borrado lógico no rompe nada (10.11). No hay link al producto.

---

## 6. `createOrder`

### 6.1 Qué se congela

Al insertar la orden se escriben una sola vez, desde la base y bajo lock: líneas (`product_id`, `product_name`, `unit_price_cents` vigente, `qty`, `line_total_cents`), `subtotal_cents`, `discount_cents`, `total_cents`, `currency = STORE_CURRENCY`, `coupon_id`, `shipping_address` (copia del perfil), `provider = env.PAYMENT_PROVIDER`, `expires_at = now() + ORDER_TTL_MINUTES`. Después de eso nada de la orden se recalcula (4.6, 8.6, P.6, R.1).

### 6.2 La transacción

Orden global de locks, igual en todo el slice para evitar deadlocks: **advisory lock del usuario → fila de `orders` → filas de `products` por `id` ascendente → filas de `coupons`**. Aislamiento `READ COMMITTED`.

```
createOrder(userId, opts) — db.transaction(tx):

 1. SELECT pg_advisory_xact_lock(hashtextextended('checkout:' || $userId, 0));
      → dos clics simultáneos del mismo usuario se ejecutan uno detrás del otro (6.7)

 2. profile = SELECT … FROM profiles WHERE user_id = $userId;
      sin fila → return err(PROFILE_REQUIRED)

 3. pending = SELECT … FROM orders WHERE user_id = $userId AND status = 'pending' FOR UPDATE;
    pendingItems = sus order_items (si hay)

 4. cart = SELECT product_id, qty FROM cart_items WHERE user_id = $userId;
    SELECT id FROM products
     WHERE id = ANY(cart.productIds ∪ pendingItems.productIds)
     ORDER BY id FOR UPDATE;                         -- un solo lock, ascendente
    lines = cart ⋈ products (name, price_cents, stock, status, deleted_at, category)

 5. Validación del carrito
      cart vacío → return err(CART_CHANGED)
      líneas con producto no publicado o borrado →
          DELETE esas cart_items; return err(CART_CHANGED)        -- se confirma: avisa y lo saca (4.5)

 6. Orden pendiente previa
      a. pending.expires_at <= now()  → releaseOrders(tx, [pending.id], 'expired'); pending = null
      b. pending "igual al carrito" → return ok({ kind: 'ready', orderId: pending.id, reused: true })
           igual = mismas líneas (product_id, qty, unit_price_cents = precio vigente),
                   mismo coupon_id que cart_coupons, misma dirección que el perfil,
                   y además (tiene provider_session_id  O  fue creada hace menos de 60 s)
      c. pending.provider_session_id != null && opts.sessionExpiredFor !== pending.id →
           return ok({ kind: 'needs_session_expiry', orderId, providerSessionId })   -- sin cambios
      d. releaseOrders(tx, [pending.id], 'cancelled')

 7. Stock (bajo lock, después de la liberación del paso 6)
      releer products.stock de las líneas;
      alguna qty > stock → return err(OUT_OF_STOCK)                -- bloquea (4.4); no reserva nada

 8. Cupón
      cc = SELECT coupon_id FROM cart_coupons WHERE user_id = $userId;
      subtotal = Σ lineTotalCents(price_cents, qty)
      subtotal < MIN_CHARGE_CENTS → return err(VALIDATION)         -- antes de consumir el cupón
      si cc:
        v = validateCouponForCart(tx, { userId, couponId, lines, subtotalCents: subtotal })   -- spec 20, solo lee
        v falla → DELETE cart_coupons; return err(COUPON_INVALID)
        UPDATE coupons SET redeemed_count = redeemed_count + 1
         WHERE id = $couponId AND redeemed_count < max_redemptions AND active AND expires_at > now()
         RETURNING id;
        cero filas → DELETE cart_coupons; return err(COUPON_INVALID)   -- otro usuario se llevó el último uso (5.3)

 9. totals = orderTotals(subtotal, cupón | null)                    -- money.ts; garantiza total ≥ MIN_CHARGE_CENTS

10. INSERT INTO orders (…, status 'pending', expires_at) RETURNING id;
11. INSERT INTO order_items (una fila por línea);
12. por cada línea, en orden de product_id:
      UPDATE products SET stock = stock - $qty, updated_at = now()
       WHERE id = $id AND stock >= $qty AND status = 'published' AND deleted_at IS NULL
       RETURNING id;
      cero filas → throw                                           -- imposible bajo lock: error de programación → rollback total
13. si hay cupón: INSERT INTO coupon_redemptions (coupon_id, user_id, order_id);
      23505 → throw                                                 -- el paso 8 ya lo validó bajo el advisory lock
14. logger.info('order.created', { userId, orderId });
    return ok({ kind: 'ready', orderId, reused: false })
```

Qué pasa si falla cada paso:

| Paso | Falla | Resultado |
| --- | --- | --- |
| 2 | Sin perfil | `PROFILE_REQUIRED`, sin cambios |
| 5 | Carrito vacío o con productos dados de baja | `CART_CHANGED`; se confirma el borrado de las líneas inválidas |
| 6c | Carrito cambió y la sesión vieja puede seguir viva | `needs_session_expiry`, sin cambios; `startCheckout` vence la sesión y reintenta |
| 7 | Stock insuficiente | `OUT_OF_STOCK`. Si el paso 6d ya canceló la orden previa, esa cancelación se confirma: su sesión ya estaba vencida en la pasarela |
| 8 | Cupón ya no vale o se agotó | `COUPON_INVALID`; se quita del carrito para que el usuario vea el total sin descuento |
| 8 | Subtotal por debajo del mínimo de la pasarela | `VALIDATION`, antes de tocar el cupón |
| 10–13 | Violación de constraint o cero filas | Excepción → rollback completo → `INTERNAL`. No queda orden, stock ni cupón tomados |
| cualquiera | Deadlock (40P01) o `serialization_failure` | `startCheckout` reintenta una vez; si vuelve a fallar, `INTERNAL` |

Carrera del último producto (6.8): dos usuarios llegan al paso 4 con el mismo producto. El `FOR UPDATE` los serializa; el segundo relee `stock = 0` en el paso 7 y recibe `OUT_OF_STOCK`. El `UPDATE` condicional del paso 12 y el CHECK `products_stock_nonneg` son la segunda y tercera barrera.

### 6.3 `startCheckout`: orquestación y doble clic

Las llamadas a la pasarela van **fuera** de la transacción (nunca hay red con locks tomados).

```
startCheckout(userId):

 1. await sweepExpiredOrders()                              -- tx propia (8.2)
 2. r = createOrder(userId)
 3. si r.kind === 'needs_session_expiry':
      e = gateway.expireSession(r.providerSessionId, r.orderId)
      error            → return err(INTERNAL)               -- no se tocó nada
      state 'complete' → return err(CONFLICT)               -- hay un pago hecho o en curso; el webhook decide
      state 'expired'  → r = createOrder(userId, { sessionExpiredFor: r.orderId })
                         si vuelve 'needs_session_expiry' → return err(INTERNAL)
 4. r es error → return
 5. o = SELECT id, total_cents, currency, expires_at, provider_session_id
          FROM orders WHERE id = r.orderId AND user_id = $userId AND status = 'pending';
    sin fila → return err(CONFLICT)
 6. si o.provider_session_id:
      s = gateway.getSession(o.provider_session_id, o.id)
      'open'     → url = s.checkoutUrl
      'complete' → return err(CONFLICT)
      'expired'  → tx: releaseOrders([o.id], 'expired'); volver al paso 2 (una sola vez)
    si no:
      s = gateway.createSession({ orderId, totalCents, currency,
                                  sessionExpiresAt: now + PROVIDER_SESSION_TTL_MINUTES })
      error → return err(INTERNAL)                          -- la orden queda pending sin sesión;
                                                            -- el próximo clic la reusa (6b) o la vence el sweep
      UPDATE orders SET provider_session_id = $sid
       WHERE id = $orderId AND status = 'pending' AND provider_session_id IS NULL RETURNING id;
      cero filas → otra request ya adjuntó una sesión: releer la orden, usar esa
                   (getSession) y expireSession de la recién creada si es distinta
 7. validar host de url (sección 4) → return ok({ checkoutUrl: url })
```

Por qué esto resuelve 6.7 (doble clic) y P.8 (volver atrás):

- **Mismo carrito, dos clics**: el advisory lock los ordena. El segundo encuentra la orden del primero, es "igual al carrito", la reusa y recibe la misma URL. Resultado: una orden, una sesión. En Stripe, además, `idempotencyKey: 'order:<id>'` hace que dos `createSession` concurrentes devuelvan la misma sesión.
- **Volver atrás y cambiar el carrito**: el siguiente "Pagar" ve que la orden pendiente ya no coincide. Antes de cancelarla, vence la sesión vieja en la pasarela. Si la pasarela dice que esa sesión ya se pagó o está en curso, no se cancela nada y se responde `CONFLICT`. La sesión vieja nunca puede pagar el carrito nuevo: paga, a lo sumo, su propia orden congelada.
- **Pagar dos veces la misma orden**: una sesión de Stripe se completa una sola vez. En Mercado Pago una preferencia puede recibir más de un pago **[NV]**: el segundo llega con la orden ya `paid`, da `order_not_pending` y queda como pago huérfano (8.3). Mitigación: al pasar a `paid`, `expireSession` de la preferencia como tarea posterior al commit.

---

## 7. Webhook

### 7.1 Ruta y handler

`src/app/api/webhooks/pagos/route.ts`: exporta solo `POST`, runtime Node.js, sin cache. Es fino: lee el body crudo y delega en `handlePaymentWebhook`.

```
POST /api/webhooks/pagos

 1. Content-Length > 262144, o body leído > 256 KB → 400
 2. rawBody = await request.text()            -- crudo, sin parsear ni re-serializar
 3. v = gateway.verifyWebhook({ rawBody, headers, url })
      falla → 400 { "error": "invalid" }
 4. e = await gateway.resolveNotification(v)
      GATEWAY_UNAVAILABLE → 503               -- la pasarela reintenta
      kind 'ignored'      → 200
 5. tx: e.kind === 'payment'         → applyPayment(tx, e.confirmation)
        e.kind === 'session_expired' → applySessionExpired(tx, e)
 6. 200 { "received": true }
 excepción → 500 { "error": "internal" }
```

- La URL del webhook se configura **solo en el panel de la pasarela**. No se manda `notification_url` ni ninguna URL de callback por request (P.5).
- El secreto de firma sale de `env.PAYMENT_WEBHOOK_SECRET`. No se usa ningún certificado, URL de claves ni dato del request para decidir contra qué verificar (P.11).
- El handler no lee cookies ni sesión de Clerk. El proxy lo deja pasar sin sesión y le aplica `webhook.payments` (300/60 s por IP).
- Las respuestas tienen el mismo cuerpo para "sin firma" y "firma inválida", y no distinguen si la orden existe.

### 7.2 Respuesta en cada caso

| Caso | HTTP | Estado de la orden | Log |
| --- | --- | --- | --- |
| Sin header de firma (6.2) | 400 | sin cambios | `webhook.rejected` `{ reason: 'missing_signature' }` |
| Firma inválida o firmada con otra clave (6.3, P.3) | 400 | sin cambios | `webhook.rejected` `{ reason: 'bad_signature' }` |
| Firma de Stripe con timestamp fuera de tolerancia (replay viejo) | 400 | sin cambios | `webhook.rejected` `{ reason: 'bad_signature' }` |
| Tipo de evento que no manejamos | 200 | sin cambios | — |
| Evento repetido (6.5, P.5) | 200 | sin cambios | `webhook.duplicate` `{ eventId }` |
| Monto distinto (6.4, P.1) | 200 | sigue `pending` | `webhook.rejected` `{ reason: 'amount_mismatch', orderId }` |
| Moneda distinta (P.2) | 200 | sigue `pending` | `webhook.rejected` `{ reason: 'currency_mismatch', orderId }` |
| Orden inexistente | 200 | — | `webhook.rejected` `{ reason: 'order_not_found' }` |
| Cuenta destino distinta (P.3) | 200 | sigue `pending` | `webhook.rejected` `{ reason: 'wrong_account', orderId }` |
| Pago ya usado en otra orden (P.4) | 200 | sigue `pending` | `webhook.rejected` `{ reason: 'payment_reused', orderId }` |
| Orden `cancelled` o `expired` con pago aprobado (6.6) | 200 | sin cambios | `payment.orphaned` `{ orderId, providerPaymentId }` |
| Orden ya `paid` con este mismo pago | 200 | sin cambios | `webhook.duplicate` |
| Pago no aprobado | 200 | sigue `pending` | — |
| Pago válido | 200 | `paid` | `order.paid` `{ orderId }` |
| Sesión vencida | 200 | `expired`, stock y cupón devueltos | `order.released` `{ orderId, to: 'expired' }` |
| Pasarela no responde al consultar el pago | 503 | sin cambios | `webhook.rejected` `{ reason: 'gateway_unavailable' }` |
| Error interno | 500 | rollback | `logger.error` |

Se loguean `eventId`, `orderId`, `providerPaymentId` y el motivo. **Nunca** el body, la firma, headers ni datos del pagador.

### 7.3 Mapeo Stripe Checkout

| Pieza | Valor |
| --- | --- |
| Crear sesión | `stripe.checkout.sessions.create({ mode: 'payment', payment_method_types: ['card'], line_items: [{ quantity: 1, price_data: { currency: order.currency.toLowerCase(), unit_amount: order.totalCents, product_data: { name } } }], client_reference_id: orderId, metadata: { order_id: orderId }, success_url: APP_URL + '/checkout/retorno?pedido=' + orderId, cancel_url: APP_URL + '/checkout', expires_at }, { idempotencyKey: 'order:' + orderId })` |
| `providerSessionId` / `checkoutUrl` | `session.id` / `session.url` |
| Vencimiento | `expires_at` en segundos Unix. Stripe exige entre 30 minutos y 24 horas desde la creación (verificado). Con exactamente 30 puede rechazar por latencia: ver sección 12 |
| Verificar firma | `stripe.webhooks.constructEvent(rawBody, headers.get('stripe-signature'), env.PAYMENT_WEBHOOK_SECRET)`. Tolerancia por defecto 300 s. Excepción → `BAD_SIGNATURE`; sin header → `MISSING_SIGNATURE` |
| Evento de pago | `checkout.session.completed` (y `checkout.session.async_payment_succeeded`, que no debería llegar con solo tarjeta) |
| Evento de vencimiento | `checkout.session.expired` (verificado) |
| `eventId` | `'stripe:' + event.id` |
| `paid` | `session.mode === 'payment' && session.payment_status === 'paid'`. `payment_status` vale `paid`, `unpaid` o `no_payment_required` **[NV]**; `status: 'complete'` solo no alcanza |
| `providerPaymentId` | `session.payment_intent` (string) |
| `orderRef` | `session.client_reference_id` (y debe coincidir con `metadata.order_id`) |
| `amountCents` / `currency` | `session.amount_total` (entero en la unidad mínima) / `session.currency.toUpperCase()` |
| Cuenta destino (P.3) | La prueba el secreto del endpoint: un evento de otra cuenta no puede venir firmado con el nuestro. Además `event.livemode === false` y `event.account` ausente. `PAYMENT_ACCOUNT_ID` no se compara |
| `getSession` | `sessions.retrieve(id)` → `status` (`open`, `complete`, `expired`) y `url` |
| `expireSession` | `sessions.expire(id)`; solo funciona con sesiones `open` (verificado). Si falla, `retrieve` para saber si quedó `complete` o `expired` |
| Tests | `stripe.webhooks.generateTestHeaderString({ payload, secret })` para firmar payloads sin red **[NV]** |

Solo tarjeta: evita medios asíncronos, donde `completed` llega antes de que la plata se mueva.

### 7.4 Mapeo Mercado Pago Checkout Pro

| Pieza | Valor |
| --- | --- |
| Crear preferencia | `POST /checkout/preferences` (SDK `Preference.create`) con `items: [{ id: orderId, title, quantity: 1, unit_price: centsToDecimal(order.totalCents), currency_id: order.currency }]`, `external_reference: orderId`, `metadata: { order_id: orderId }`, `back_urls: { success, failure, pending }` (las tres a `/checkout/retorno?pedido=<id>`), `auto_return: 'approved'`, `binary_mode: true`, `payment_methods: { excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }], installments: 1 }`, `expires: true`, `expiration_date_from`, `expiration_date_to` (ISO 8601 con offset). **Sin `notification_url`** |
| `providerSessionId` / `checkoutUrl` | `preference.id` / `preference.init_point` (o `sandbox_init_point` **[NV]**) |
| `external_reference` | Hasta 64 caracteres; letras, números, guiones y guiones bajos (verificado): un UUID entra |
| `binary_mode` | El pago se resuelve solo como aprobado o rechazado, sin estados pendientes (verificado) |
| Verificar firma | Header `x-signature: ts=<ts>,v1=<hex>` y header `x-request-id`. `dataId = url.searchParams.get('data.id')`. Manifest `id:<dataId>;request-id:<x-request-id>;ts:<ts>;`. `HMAC-SHA256(env.PAYMENT_WEBHOOK_SECRET, manifest)` en hex, comparado con `v1` usando `crypto.timingSafeEqual` (formato verificado en la doc oficial). Falta algún dato → `MISSING_SIGNATURE` |
| Validación extra | `dataId` debe cumplir `^\d{1,20}$` **antes** de usarse; si no, `MALFORMED`. Evita inyectar rutas en la consulta siguiente |
| Tipo | Solo `type=payment` (query o body). Otros tipos, ya con firma válida → `ignored` |
| Consultar el pago | `GET https://api.mercadopago.com/v1/payments/<dataId>` con `Authorization: Bearer env.PAYMENT_SECRET_KEY` (SDK `Payment.get`). Host fijo en el código. **La notificación solo trae el id: monto, moneda, estado y referencia salen de esta consulta, nunca del body** |
| `eventId` | `'mercadopago:payment:' + id + ':' + status`. Se arma con el id firmado y el estado consultado, no con el `id` de notificación del body, que no está cubierto por la firma |
| `paid` | `status === 'approved'` |
| `providerPaymentId` | `String(payment.id)` |
| `orderRef` | `payment.external_reference` |
| `amountCents` / `currency` | `decimalToCents(payment.transaction_amount)` / `payment.currency_id` |
| Cuenta destino (P.3) | `String(payment.collector_id) === env.PAYMENT_ACCOUNT_ID` **[NV]** nombre exacto del campo |
| Pago inexistente en nuestra cuenta (404) | `ignored` + log |
| `getSession` | `GET /checkout/preferences/<id>` → `init_point`; `expired` si `expiration_date_to` ya pasó; `complete` si `GET /v1/payments/search?external_reference=<orderId>` devuelve algún pago `approved` o `in_process` |
| `expireSession` | `PUT /checkout/preferences/<id>` con `expires: true` y `expiration_date_to = ahora`, y después la misma búsqueda de pagos **[NV]** |
| No hay evento de vencimiento | La expiración depende de `sweepExpiredOrders` |

Conversión de montos (solo en este adaptador, porque la API de Mercado Pago usa decimales):

- `centsToDecimal(cents)`: `Number((cents / 100).toFixed(2))`, con `assertCents` antes.
- `decimalToCents(n)`: `String(n)` debe cumplir `^\d+(\.\d{1,2})?$`; se convierte con aritmética entera sobre el string. Si no cumple (más de dos decimales, notación científica, negativo) el monto se trata como distinto → `amount_mismatch`. Sin `parseFloat`.

---

## 8. Expiración y liberación

### 8.1 `releaseOrders(tx, orderIds, to)`

```
 1. released = UPDATE orders SET status = $to, closed_at = now()
                WHERE id = ANY($orderIds) AND status = 'pending' RETURNING id;
    vacío → return []                       -- otra transacción ya las pagó o liberó

 2. SELECT id FROM products
     WHERE id IN (SELECT product_id FROM order_items WHERE order_id = ANY($released))
     ORDER BY id FOR UPDATE;

 3. UPDATE products p SET stock = p.stock + r.qty, updated_at = now()
      FROM (SELECT product_id, SUM(qty)::int AS qty
              FROM order_items WHERE order_id = ANY($released) GROUP BY product_id) r
     WHERE p.id = r.product_id;

 4. WITH d AS (DELETE FROM coupon_redemptions WHERE order_id = ANY($released) RETURNING coupon_id)
    UPDATE coupons c SET redeemed_count = c.redeemed_count - x.n
      FROM (SELECT coupon_id, COUNT(*)::int AS n FROM d GROUP BY coupon_id) x
     WHERE c.id = x.coupon_id;

 5. logger.info('order.released', { orderId, to }) por cada una; return released
```

- El paso 3 agrega por producto: un `UPDATE … FROM` con varias filas para el mismo producto solo aplicaría una.
- Solo las órdenes que el paso 1 efectivamente movió devuelven stock: liberar dos veces la misma orden es imposible (6.5).
- El stock se devuelve aunque el producto esté en borrador o con borrado lógico.
- Al borrarse la redención, el usuario puede volver a usar ese cupón en otro intento.

### 8.2 `sweepExpiredOrders()`

Transacción propia, separada de `createOrder` para no acumular locks de productos ajenos.

```
 ids = SELECT id FROM orders
        WHERE status = 'pending' AND expires_at <= now()
        ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED;
 releaseOrders(tx, ids, 'expired');
```

- `SKIP LOCKED` y `LIMIT 20`: dos barridos concurrentes no se esperan y el trabajo por request está acotado.
- Se llama: al empezar `startCheckout` (siempre), desde `handlePaymentWebhook` después de responder, y con `after()` en `/checkout`, `/checkout/retorno` y `/pedidos`. Las llamadas por `after()` pasan por un candado en Redis (`SET sweep:lock 1 NX EX 30`) para correr como mucho una vez cada 30 s.
- **Trampa a evitar**: sin cron, una orden abandonada que reservó la última unidad deja el producto en stock 0 y nadie puede agregarlo al carrito, así que nadie dispara el barrido. Por eso se pide a los specs de carrito y catálogo que también lo disparen (sección 12).

Tiempos: la sesión de la pasarela vence antes que la orden (`PROVIDER_SESSION_TTL_MINUTES` < `ORDER_TTL_MINUTES`), así que cuando el reloj vence la orden ya no se puede pagar. Con Stripe, además, `checkout.session.expired` la libera sin esperar al barrido.

### 8.3 Pago aprobado sobre una orden ya cerrada

Puede pasar si el webhook llega tarde (la pasarela reintenta durante horas) y el barrido ya venció la orden, o en Mercado Pago si se paga dos veces la misma preferencia.

Decisión: **la orden no revive**. `cancelled → paid` y `expired → paid` no existen (6.6); el stock ya puede estar vendido a otro. El handler:

1. Confirma el evento en `payment_events` con `order_id` de la orden.
2. Loguea `payment.orphaned` con `orderId` y `providerPaymentId`.
3. Responde 200.

El reembolso se hace **a mano desde el panel de la pasarela**. No hay reembolso automático ni endpoint de reembolso: sería superficie nueva para un caso que el diseño ya vuelve raro. Queda como paso del ensayo final revisar los logs por `payment.orphaned`.

Lo que reduce la probabilidad: margen entre vencimiento de sesión y de orden; `expireSession` antes de cancelar; solo tarjeta en Stripe; `binary_mode` y sin medios offline en Mercado Pago; y que un pago que llega con la orden todavía `pending` se acepta aunque `expires_at` ya haya pasado (el barrido todavía no corrió y el stock sigue reservado).

---

## 9. Mis pedidos

- **Lista** (`/pedidos`): `requireUser()` → `listOrdersForUser(user.userId, page)`. `page` sale de `?pagina=`, validado con `z.coerce.number().int().min(1).max(500)`; cualquier otro valor es 1. La página no lee ningún otro parámetro: `?user_id=B` se ignora (7.2).
- **Detalle** (`/pedidos/[id]`): `requireUser()`; `z.uuid()` sobre `params.id`, si falla `notFound()`; `getOrderForUser(user.userId, id)`, si devuelve `null` `notFound()`. Es el mismo `notFound()` para id mal formado, pedido inexistente y pedido ajeno: misma respuesta y mismo cuerpo (7.1, 7.6).
- **Sin sesión** (7.3): el proxy responde 401 a `curl` y redirige a `/ingresar` en navegación de documento, antes de llegar a la página.
- **Acciones** (7.4): no existe ninguna acción ni ruta que modifique un pedido. `PUT`, `PATCH` y `DELETE` dan 405 en el proxy; un `POST` a `/pedidos/<id>` sin un id de acción válido no ejecuta nada.
- **Identificadores** (7.5): `orders.id` es UUID v4 generado por la base.
- **Render**: nombre de producto y dirección se muestran como texto por React (8.3).
- El listado de todos los pedidos para el admin es de `features/admin/orders-dal.ts` (spec de B), con `requireAdmin()`. Este DAL no tiene ninguna función sin `userId`.

---

## 10. Tabla de cobertura

Estados: **cubierto**, **excepción** o **pendiente** (se corre contra el deploy). `<S>` es el origen del sitio.

### 10.1 Secciones 6 y 7 del checklist

| Ítem | Mecanismo | Prueba | Estado |
| --- | --- | --- | --- |
| 6.1 Redirect falso | `/checkout/retorno` es de solo lectura; nada fuera del webhook escribe `paid` | `tests/e2e/checkout.spec.ts`: crear orden, abrir `/checkout/retorno?pedido=<id>` sin pagar, la base sigue en `pending`. Manual: lo mismo en producción | cubierto |
| 6.2 Webhook sin firma | `verifyWebhook` → 400 | `checkout-webhook.test.ts` "sin firma". Manual: `curl -i -X POST <S>/api/webhooks/pagos -H 'content-type: application/json' -d '{"status":"paid","order_id":"<ID>"}'` → 400. La ruta `/webhooks/pagos` del checklist no existe: da 404 | cubierto |
| 6.3 Firma inválida | Igual, firma verificada con el secreto de env | `checkout-webhook.test.ts` "firma con otra clave". Manual: el curl anterior con `-H 'stripe-signature: t=1,v1=00'` o `-H 'x-signature: ts=1,v1=00'` → 400 | cubierto |
| 6.4 Monto distinto | Paso 4 de `applyPayment` | `checkout-invariant.test.ts` I.4 | cubierto |
| 6.5 Replay | `payment_events.event_id` + `WHERE status = 'pending'`; el stock se descuenta al crear, no al pagar | `checkout-webhook.test.ts` "replay": mismo evento dos veces, stock y `redeemed_count` iguales, un solo `paid` | cubierto |
| 6.6 Estado inválido | Sección 2; trigger pedido en 12 | `checkout-state-machine.test.ts`: pago sobre `cancelled` y sobre `expired` no cambia nada; liberar una `paid` no cambia nada | cubierto |
| 6.7 Doble clic | Advisory lock + reuso de la pendiente + índice `orders_one_pending_per_user` + clave de idempotencia en Stripe | `checkout-create-order.test.ts` "doble clic": 5 `startCheckout` en paralelo → 1 orden, 1 sesión | cubierto. No usamos header `Idempotency-Key` propio: la acción no tiene input |
| 6.8 Race de stock | `FOR UPDATE` + `UPDATE` condicional + CHECK | `checkout-create-order.test.ts` "último producto": 2 usuarios en paralelo → 1 orden, 1 `OUT_OF_STOCK`, stock 0 | cubierto |
| 6.9 Tarjeta | Checkout hospedado; no hay campo de tarjeta en nuestro dominio | Manual: DevTools → Network durante el pago, ningún request a `<S>` lleva datos de tarjeta | cubierto por diseño; verificar |
| 6.10 Secretos | Claves solo en env de Vercel; sin `NEXT_PUBLIC_` | `git log -p \| grep -iE 'sk_(test\|live)\|whsec_\|APP_USR-\|TEST-'` y gitleaks en CI | cubierto |
| 7.1 IDOR básico | `WHERE id AND user_id`; `notFound()` | `tests/e2e/orders-idor.spec.ts`: B abre `/pedidos/<id de A>` → 404. `orders-dal.test.ts` | cubierto |
| 7.2 Listado | La página solo lee `pagina` | `orders-idor.spec.ts`: `/pedidos?user_id=<A>` con sesión de B muestra solo lo de B | cubierto |
| 7.3 Sin sesión | Proxy | `curl -i <S>/pedidos` → 401; `orders-idor.spec.ts` | cubierto |
| 7.4 Acciones ajenas | No existen acciones sobre pedidos | `orders-idor.spec.ts`: `PUT`/`DELETE` a `/pedidos/<id de A>` → 405; `POST` → sin efecto, la orden no cambia | cubierto. Responde 405 y no 404 para métodos no soportados |
| 7.5 Identificadores | `uuid` con `defaultRandom()` | Inspección de una URL de pedido | cubierto |
| 7.6 Errores | Mismo `notFound()` en los tres casos | `orders-idor.spec.ts`: compara status y cuerpo de id ajeno vs UUID inexistente | cubierto |
| 7.7 Automatizado | Playwright con dos usuarios en CI | `tests/e2e/orders-idor.spec.ts` en cada push | cubierto |

### 10.2 Invariante

| Ítem | Dónde se verifica | Test |
| --- | --- | --- |
| I.1 | `applyPayment` paso 2: la orden se busca en nuestra base por el dato firmado; el total es el guardado | `checkout-invariant.test.ts` "I.1: evento válido para orden inexistente no crea ni paga nada" |
| I.2 | `verifyWebhook` + `c.paid` (paso 1) + cuenta destino (paso 3) | "I.2: firma inválida", "I.2: pago no aprobado", "I.2: otra cuenta" |
| I.3 | `payment_events` (paso 0) + estado `pending` y `provider_payment_id` único (paso 5) | "I.3: replay", "I.3: mismo pago en dos órdenes" |
| I.4 | Paso 4 | "I.4: monto menor", "I.4: monto mayor", "I.4: otra moneda con el mismo número" |

Estado de los cuatro: cubierto.

### 10.3 Ataques de los papers

| Ítem | Mecanismo | Prueba | Estado |
| --- | --- | --- | --- |
| P.1 Monto manipulado | El monto que se cobra sale de `orders.total_cents`; el webhook lo compara contra el mismo campo | `checkout-invariant.test.ts` I.4. En sandbox no hay forma de pagar menos: el checkout hospedado fija el monto | cubierto |
| P.2 Moneda alterada | Comparación de `currency` aunque la tienda use una sola | I.4 "otra moneda" | cubierto |
| P.3 Pago a otro receptor | Secreto de webhook propio; `collector_id` en Mercado Pago; `livemode` en Stripe | I.2 "firma con otra clave" → 400; "otra cuenta" → `wrong_account` | cubierto |
| P.4 Reuso de token u orden | `provider_session_id` único guardado al crear la sesión; `provider_payment_id` único guardado al confirmar; la orden se resuelve desde el propio pago | I.3 "mismo pago en dos órdenes": pagar A, reenviar el evento apuntando a B → B sigue `pending` | cubierto. El id de pago recién existe cuando se paga: al crear guardamos el id de sesión |
| P.5 Replay de notificación | `payment_events`; URL del webhook solo en el panel | `checkout-webhook.test.ts` "replay" | cubierto |
| P.6 Carrito modificado tras pagar | Orden congelada; `applyPayment` no lee `cart_items` salvo para limpiar las líneas compradas | `checkout-webhook.test.ts` "P.6": crear orden, agregar un producto al carrito, entregar el webhook → la orden tiene los ítems y total originales; el producto nuevo sigue en el carrito | cubierto |
| P.7 Saltear el pago | Retorno de solo lectura | Igual que 6.1 | cubierto |
| P.8 Volver atrás | No se bloquea el carrito: se congela la orden. Cambiar el carrito obliga a vencer la sesión vieja y crear otra orden | `checkout-create-order.test.ts` "P.8": orden, cambio de carrito, `startCheckout` → sesión vieja vencida, orden vieja `cancelled`, stock devuelto, orden nueva con el carrito nuevo. Y "P.8 con pago en curso" → `CONFLICT`, nada cambia | cubierto, con otra defensa que la sugerida |
| P.9 Estado de otra orden o cookie | No hay cookies propias; el handler no lee cookies; la orden sale del evento firmado | `checkout-webhook.test.ts` "P.9": request con cookie `order_id=<otra>` y query `?order=<otra>` no cambia qué orden se paga | cubierto |
| P.10 Token firmado expuesto | Ninguna clave ni firma llega al cliente | `tests/e2e/checkout.spec.ts`: el HTML de `/checkout` no contiene `sk_`, `whsec_`, `APP_USR`, `access_token`. Manual: revisar el bundle | cubierto |
| P.11 Certificado del atacante | SDK oficial o HMAC local con secreto fijo de env; host de la API fijo; `data.id` validado como numérico | `checkout-webhook.test.ts` "P.11": evento firmado con un secreto generado por el test → 400; `data.id=../x` → 400 | cubierto |
| P.12 Operación repetible | `coupon_redemptions_coupon_user_unique` + `UPDATE` condicional de `redeemed_count` en la transacción de `createOrder` | `checkout-create-order.test.ts` "cupón de un uso, 20 usuarios en paralelo" → 1 orden con descuento, 19 `COUPON_INVALID` | cubierto |

### 10.4 Reglas de diseño

| Ítem | Cómo se cumple | Estado |
| --- | --- | --- |
| R.1 | `createOrder` corre antes de crear la sesión; el monto de la sesión sale de la orden | cubierto |
| R.2 | `/checkout/retorno` solo consulta; ignora los parámetros de la pasarela | cubierto |
| R.3 | Un solo `UPDATE … status = 'paid'` en todo el repo, en `webhook.ts`. Sin proveedor falso ni flag de test. Lint: `no-restricted-syntax` sobre el literal `'paid'` fuera de `webhook.ts`, el schema y los DTOs | cubierto |
| R.4 | `tests/integration/checkout-invariant.test.ts` en CI en cada push | cubierto |
| R.5 | Secciones 7.3 y 7.4 | cubierto; depende de la pasarela elegida |

---

## 11. Tests automáticos

Integración (Vitest, Postgres real, sin red). La pasarela se instancia con el secreto de test y, donde consulta por red (Mercado Pago), con un cliente HTTP inyectado que devuelve respuestas fijas. La firma siempre se verifica de verdad.

| Archivo | Casos |
| --- | --- |
| `tests/integration/checkout-create-order.test.ts` | orden feliz: congela ítems, precios, total, moneda y dirección · sin perfil · carrito vacío · producto en borrador o borrado se saca del carrito (4.5) · precio cambiado usa el vigente (4.6) · stock insuficiente · **último producto, 2 usuarios en paralelo** (6.8) · **doble clic, 5 llamadas en paralelo** (6.7) · carrito cambiado cancela la pendiente y devuelve stock (P.8) · P.8 con pago en curso → `CONFLICT` · cupón de un uso con 20 usuarios en paralelo (5.3, P.12) · cupón inválido al momento de pagar se quita · fallo de `createSession` deja la orden reusable · cambiar la dirección del perfil no altera una orden existente (8.6) |
| `tests/integration/checkout-invariant.test.ts` | **I.1** orden inexistente · **I.2** sin firma, firma inválida, pago no aprobado, otra cuenta · **I.3** replay, mismo pago en dos órdenes · **I.4** monto menor, monto mayor, otra moneda · caso positivo: las cuatro se cumplen → `paid` |
| `tests/integration/checkout-webhook.test.ts` | cada fila de la tabla 7.2 con su status HTTP · **replay**: stock y cupón sin cambios (6.5) · evento desconocido · body mayor a 256 KB · P.6 · P.9 · P.11 · excepción en la transacción no deja fila en `payment_events` · por proveedor: parseo y firma de Stripe y de Mercado Pago, `decimalToCents` con montos raros |
| `tests/integration/checkout-state-machine.test.ts` | pago sobre `cancelled` y sobre `expired` (6.6) · liberar una `paid` es no-op · **carrera pago vs expiración**: `applyPayment` y `releaseOrders` en paralelo sobre la misma orden → exactamente uno gana y el stock queda consistente · liberar dos veces no duplica stock · trigger de la base rechaza `paid → pending` |
| `tests/integration/checkout-expiration.test.ts` | barrido vence solo las vencidas · devuelve stock agregado cuando dos órdenes comparten producto · borra la redención y decrementa el cupón · dos barridos en paralelo · pago que llega con `expires_at` pasado pero orden `pending` se acepta · evento de sesión vencida libera |
| `tests/integration/orders-dal.test.ts` | `getOrderForUser` con usuario ajeno → `null` · lista solo lo propio · paginación con tope · DTO sin campos internos · detalle con producto borrado (10.11) |

E2E (Playwright, dos usuarios):

| Archivo | Casos |
| --- | --- |
| `tests/e2e/orders-idor.spec.ts` | **IDOR con dos usuarios** (7.1, 7.7) · `?user_id=` ignorado (7.2) · sin sesión → 401 (7.3) · métodos no soportados (7.4) · 404 idéntico (7.6) |
| `tests/e2e/checkout.spec.ts` | retorno sin pagar deja `pending` (6.1) · HTML sin secretos (P.10) · `startCheckoutAction` con claves extra en el body es rechazada · flujo completo: crear orden y entregar al servidor local un webhook firmado con el secreto de test → `/pedidos/<id>` muestra "pagado" |

El flujo completo en e2e necesita crear una sesión real en el sandbox (clave de test como secreto de CI). No se agrega un proveedor falso al código de producción: sería un atajo hacia `paid` (R.3). Si no hay clave en CI, ese caso corre solo en local.

Manual contra producción, antes de la demo: compra real con tarjeta de prueba, los dos `curl` de 6.2 y 6.3, 6.9 en DevTools, y revisar logs por `payment.orphaned`.

---

## 12. Cambios pedidos al contrato

No edité `00-fundaciones.md`. Pedidos, en orden de importancia:

1. **TTLs** (`money.ts`): `PROVIDER_SESSION_TTL_MINUTES = 31` y `ORDER_TTL_MINUTES = 40`. Stripe rechaza `expires_at` a menos de 30 minutos de la creación, y con 30 exactos la latencia lo puede dejar por debajo. El margen entre sesión y orden pasa de 5 a 9 minutos, lo que achica la ventana de pagos huérfanos.
2. **Barrido fuera de `createOrder`** (invariante 8 del contrato): el barrido corre en transacción propia antes de `createOrder`, no dentro, para no mezclar locks de productos ajenos. Además se pide que **`addItem` del carrito** (spec 20) y **el detalle de producto** (spec 10) llamen `after(() => sweepExpiredOrders())`, por la trampa de la última unidad descrita en 8.2.
3. **Triggers de base** (migración SQL a mano): `orders` solo cambia de estado desde `pending` y no cambia sus campos congelados; `order_items` no admite `UPDATE` ni `DELETE`.
4. **`payment_events`**: agregar `outcome text not null` y `provider_payment_id text`. Hoy el resultado de un evento rechazado o huérfano queda solo en logs; con estas columnas se puede auditar desde la base.
5. **Eventos de log** (contrato 5.9): sumar `order.created`, `order.paid`, `order.released` y `payment.orphaned` a la lista de nombres fijos.
6. **`PAYMENT_ACCOUNT_ID`**: obligatoria solo con `PAYMENT_PROVIDER = mercadopago`. Con Stripe no hay campo contra qué compararla.
7. **CSP `form-action`**: el checkout navega con `window.location.assign`, no con un form ni con `redirect()` de la acción. `<CHECKOUT>` en `form-action` no hace falta (resuelve el supuesto 10 del contrato, a confirmar en el deploy).
8. **Lint**: prohibir el literal `'paid'` en asignaciones fuera de `features/checkout/webhook.ts`.
9. **Archivos**: se agregan `features/checkout/gateways/stripe.ts` y `gateways/mercadopago.ts` a la estructura de carpetas.
10. **Aviso al spec 20**: al pasar a `paid`, este slice borra de `cart_items` las líneas compradas y la fila de `cart_coupons` del usuario.

---

## 13. Supuestos no verificados

Sobre el spec de carrito y cupón (se escribe en paralelo):

1. `computeCartTotals(userId): Promise<CartTotalsDto>` existe en `features/cart/dal.ts` y devuelve líneas, subtotal, descuento, total y cupón aplicado. El contrato no la nombra. Solo se usa para **mostrar** `/checkout`; `createOrder` relee todo bajo lock.
2. `validateCouponForCart(tx, { userId, couponId, lines, subtotalCents }): Promise<Result<{ id; type; value }, AppError>>` existe en `features/coupons/dal.ts`, **solo lee** (no toca `redeemed_count` ni `coupon_redemptions`) y valida activo, vigencia, categoría, mínimo y que el usuario no lo haya usado.
3. El carrito calcula el descuento con `orderTotals` de `money.ts`, igual que `createOrder`. Si usa otra base (por ejemplo, solo las líneas de la categoría del cupón), el total mostrado y el cobrado van a diferir.
4. El spec de carrito no escribe en `orders`, `coupon_redemptions`, `coupons.redeemed_count` ni `products.stock`.
5. El spec de perfil expone una lectura de `profiles` por `userId`; `createOrder` lee la tabla directo dentro de su transacción.

Sobre las pasarelas:

6. **Stripe**: valores de `payment_status` (`paid` / `unpaid` / `no_payment_required`); `stripe.webhooks.generateTestHeaderString`; que la clave de idempotencia devuelva la misma sesión ante dos creaciones concurrentes; que la cuenta de test pueda cobrar en `STORE_CURRENCY`; monto mínimo.
7. **Mercado Pago**: nombre exacto del campo de cuenta destino (`collector_id`); que el webhook configurado en el panel se dispare para pagos de Checkout Pro sin `notification_url` y venga con `x-signature`; si `data.id` hay que pasarlo a minúsculas (irrelevante para ids numéricos); si la firma tiene tolerancia de tiempo; `init_point` vs `sandbox_init_point` y sus hosts; que actualizar `expiration_date_to` invalide un checkout ya abierto; que una preferencia acepte más de un pago; búsqueda de pagos por `external_reference`.
8. `after()` de `next/server` disponible y estable en la versión instalada, y que corra en funciones de Vercel después de responder.
9. `pg_advisory_xact_lock` a través del pooler de Neon en modo transacción (los locks de transacción deberían funcionar; los de sesión no).
10. Que `next-safe-action` acepte `z.strictObject({})` como input de una acción invocada sin argumentos.

Decisiones abiertas de este slice:

- **Pasarela**: define qué adaptador se implementa primero. El otro apartado queda como referencia.
- **Reembolso de huérfanos**: manual. Si el equipo quiere automatizarlo, es una llamada más en el adaptador, disparada solo desde el webhook verificado.
- **E2E del flujo completo en CI**: requiere la clave de test de la pasarela como secreto del repo.

### Fuentes consultadas

- [Mercado Pago: Webhooks y validación de `x-signature`](https://www.mercadopago.com/developers/es/docs/your-integrations/notifications/webhooks)
- [Mercado Pago: crear preferencia](https://www.mercadopago.com.ar/developers/es/reference/online-payments/checkout-pro/preferences/create-preference/post.md)
- [Mercado Pago: configuración de preferencias](https://www.mercadopago.com/developers/en/docs/checkout-pro/checkout-customization/preferences)
- [Stripe: Checkout Sessions](https://docs.stripe.com/api/checkout/sessions)
- [Stripe: expirar una sesión](https://docs.stripe.com/api/checkout/sessions/expire)
- [Stripe: manejo de inventario limitado](https://docs.stripe.com/payments/checkout/managing-limited-inventory)
