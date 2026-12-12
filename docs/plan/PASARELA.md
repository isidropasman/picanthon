# Pasarela definida: Stripe Checkout (modo test)

Decisión del equipo (12 dic 2026, 11:35): la consigna no fija pasarela y no hay credenciales dadas, así que usamos la más segura y rápida de conectar: **Stripe Checkout hospedado en modo test**.

## Por qué

- Checkout hospedado: los datos de tarjeta nunca tocan nuestro backend.
- Webhooks firmados con HMAC y timestamp (`Stripe-Signature`), verificados con el SDK oficial y un secreto fijo de configuración (P.11).
- Sandbox inmediato, sin validación de comercio.

## Reglas para el adaptador

- Paquete oficial `stripe` (ya instalado). Nada de HMAC a mano.
- Crear sesión: `stripe.checkout.sessions.create` con `mode: 'payment'`, `client_reference_id = order.id`, `metadata.order_id = order.id`, un único `line_items[0].price_data` con `currency` y `unit_amount = order.total_cents` leídos de la orden guardada, `expires_at` según el TTL del contrato (mínimo 30 min de Stripe), `success_url` y `cancel_url` armadas desde `APP_URL` (nunca desde el header Host), y `idempotencyKey = order.id`.
- Guardar `session.id` en la orden (constraint único) dentro de la misma operación que la crea.
- Webhook `POST /api/webhooks/pagos`: leer el raw body con `await request.text()`, `stripe.webhooks.constructEvent(rawBody, header, PAYMENT_WEBHOOK_SECRET)`. Sin header o firma inválida: 400 y no se toca nada.
- Eventos: `checkout.session.completed` (y `checkout.session.async_payment_succeeded`) → aplicar invariante; `checkout.session.expired` → expirar y liberar. Cualquier otro: 200 y se ignora.
- Invariante al aplicar el pago: `event.livemode === false` en sandbox; `session.payment_status === 'paid'`; `session.id` igual al guardado en la orden; `session.client_reference_id === order.id`; `session.amount_total === order.total_cents`; `session.currency === order.currency` en minúsculas; orden en `pending`; `event.id` no procesado antes (`payment_events`).
- Cuenta destino (P.3): el secreto de webhook es propio de nuestra cuenta; además, si `PAYMENT_ACCOUNT_ID` está definida, comparar con `event.account` cuando venga.
- Moneda: ARS en centavos. Si Stripe rechaza ARS en la cuenta de sandbox, la moneda se cambia en una sola constante.

## Variables de entorno

- `PAYMENT_PROVIDER=stripe`
- `PAYMENT_SECRET_KEY` (alias aceptado: `STRIPE_SECRET_KEY`)
- `PAYMENT_WEBHOOK_SECRET` (alias aceptado: `STRIPE_WEBHOOK_SECRET`)
- Ninguna clave con prefijo `NEXT_PUBLIC_`: con checkout hospedado el cliente no necesita la publishable key.

## Tarjetas de prueba

- Pago aprobado: `4242 4242 4242 4242`, cualquier fecha futura y CVC.
- Pago rechazado: `4000 0000 0000 0002`.
