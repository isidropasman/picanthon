import 'server-only';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db, type Tx } from '@/db/client';
import { cartCoupons, cartItems, orderItems, orders, products, type ShippingAddress } from '@/db/schema';
import { reconcileCart } from '@/features/cart/dal';
import { getPaymentGateway, type PaymentGateway } from '@/features/checkout/payment-provider';
import { consumeCoupon, releaseCoupon } from '@/features/coupons/dal';
import { getShippingAddressForOrder } from '@/features/profile/dal';
import { env } from '@/env';
import { appError, type AppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import {
  MAX_ORDER_TOTAL_CENTS,
  MIN_CHARGE_CENTS,
  ORDER_TTL_MINUTES,
  PROVIDER_SESSION_TTL_MINUTES,
  STORE_CURRENCY,
} from '@/lib/money';
import { redis } from '@/lib/redis';
import { err, ok, type Result } from '@/lib/result';

export type CreateOrderOutcome =
  | { kind: 'ready'; orderId: string; reused: boolean }
  | { kind: 'needs_session_expiry'; orderId: string; providerSessionId: string };

type CreateOrderOptions = { sessionExpiredFor?: string };

// Una pendiente sin sesión solo se reusa mientras su expires_at de pasarela (created_at + TTL) siga
// a más de 30 minutos, que es el mínimo que acepta Stripe. Pasado eso se cancela y se crea otra.
const SESSIONLESS_REUSE_SECONDS = 45;
const SWEEP_BATCH = 20;
const SWEEP_LOCK_SECONDS = 30;
const RETRYABLE_PG_CODES = new Set(['40P01', '40001']);

class CouponLostError extends Error {}

function pgErrorCode(cause: unknown): string | null {
  let current: unknown = cause;
  for (let depth = 0; depth < 4; depth += 1) {
    if (typeof current !== 'object' || current === null) return null;
    if ('code' in current && typeof current.code === 'string') return current.code;
    current = 'cause' in current ? current.cause : null;
  }
  return null;
}

export async function releaseOrders(
  tx: Tx,
  orderIds: string[],
  to: 'cancelled' | 'expired',
): Promise<string[]> {
  if (orderIds.length === 0) return [];
  const rows = await tx
    .update(orders)
    .set({ status: to, closedAt: sql`now()` })
    .where(and(inArray(orders.id, orderIds), eq(orders.status, 'pending')))
    .returning({ id: orders.id });
  const released = rows.map((row) => row.id);
  if (released.length === 0) return [];

  const reserved = tx
    .select({ productId: orderItems.productId })
    .from(orderItems)
    .where(inArray(orderItems.orderId, released));
  await tx
    .select({ id: products.id })
    .from(products)
    .where(inArray(products.id, reserved))
    .orderBy(asc(products.id))
    .for('update');

  // Agregado por producto: un UPDATE … FROM con dos filas del mismo producto aplicaría solo una.
  await tx.execute(sql`
    update products p
       set stock = p.stock + r.qty, updated_at = now()
      from (
        select ${orderItems.productId} as product_id, sum(${orderItems.qty})::int as qty
          from ${orderItems}
         where ${inArray(orderItems.orderId, released)}
         group by ${orderItems.productId}
      ) r
     where p.id = r.product_id
  `);

  for (const orderId of released) {
    await releaseCoupon(tx, { orderId });
    logger.info('order.released', { orderId, to });
  }
  return released;
}

async function closeExpiredOrder(
  order: { id: string; providerSessionId: string | null },
  gateway: PaymentGateway,
): Promise<void> {
  if (order.providerSessionId !== null) {
    // Antes de devolver el stock se cierra la sesión en la pasarela: una sesión viva sobre una orden
    // vencida terminaría en un cobro sin mercadería.
    const session = await gateway.expireSession(order.providerSessionId, order.id);
    if (!session.ok) return;
    if (session.value.state === 'complete') {
      logger.error('payment.orphaned', { orderId: order.id, reason: 'paid_session_on_expired_order' });
      return;
    }
  }
  await db.transaction((tx) => releaseOrders(tx, [order.id], 'expired'));
}

// Una transacción por orden y errores aislados: una orden que falla no frena a las demás ni al
// checkout que disparó el barrido.
export async function sweepExpiredOrders(gateway: PaymentGateway = getPaymentGateway()): Promise<void> {
  try {
    const expired = await db
      .select({ id: orders.id, providerSessionId: orders.providerSessionId })
      .from(orders)
      .where(and(eq(orders.status, 'pending'), sql`${orders.expiresAt} <= now()`))
      .orderBy(asc(orders.expiresAt))
      .limit(SWEEP_BATCH);
    for (const order of expired) {
      try {
        await closeExpiredOrder(order, gateway);
      } catch (cause) {
        logger.error('sweep.order_failed', { orderId: order.id, cause });
      }
    }
  } catch (cause) {
    logger.error('sweep.failed', { cause });
  }
}

// Para after(): con Redis corre como mucho una vez cada 30 s entre todas las instancias.
export async function sweepExpiredOrdersThrottled(): Promise<void> {
  try {
    if (redis) {
      const acquired = await redis.set('sweep:lock', 1, { nx: true, ex: SWEEP_LOCK_SECONDS });
      if (acquired !== 'OK') return;
    }
  } catch (cause) {
    logger.error('sweep.lock_failed', { cause });
  }
  await sweepExpiredOrders();
}

function sameAddress(a: ShippingAddress, b: ShippingAddress): boolean {
  return (
    a.fullName === b.fullName &&
    a.street === b.street &&
    a.city === b.city &&
    a.province === b.province &&
    a.postalCode === b.postalCode
  );
}

async function createOrderTx(
  tx: Tx,
  userId: string,
  opts: CreateOrderOptions,
): Promise<Result<CreateOrderOutcome, AppError>> {
  // Serializa los checkouts del mismo usuario: dos clics simultáneos corren uno detrás del otro.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('checkout:' || ${userId}, 0))`);

  const address = await getShippingAddressForOrder(userId, tx);
  if (!address.ok) return address;

  const [pending] = await tx
    .select({
      id: orders.id,
      couponId: orders.couponId,
      shippingAddress: orders.shippingAddress,
      providerSessionId: orders.providerSessionId,
      expiresAt: orders.expiresAt,
      expired: sql<boolean>`${orders.expiresAt} <= now()`,
      recent: sql<boolean>`${orders.createdAt} > now() - make_interval(secs => ${SESSIONLESS_REUSE_SECONDS})`,
    })
    .from(orders)
    .where(and(eq(orders.userId, userId), eq(orders.status, 'pending')))
    .for('update');
  const pendingItems = pending
    ? await tx
        .select({
          productId: orderItems.productId,
          qty: orderItems.qty,
          unitPriceCents: orderItems.unitPriceCents,
        })
        .from(orderItems)
        .where(eq(orderItems.orderId, pending.id))
    : [];

  const cart = await tx
    .select({ productId: cartItems.productId, qty: cartItems.qty })
    .from(cartItems)
    .where(eq(cartItems.userId, userId))
    .orderBy(asc(cartItems.productId));
  if (cart.length === 0) return err(appError('CART_CHANGED'));
  const cartProductIds = cart.map((line) => line.productId);

  // Un solo lock ascendente sobre la unión: liberar la pendiente y reservar el carrito nuevo tocan
  // productos distintos, y tomarlos en dos tandas abriría un deadlock entre checkouts cruzados.
  const lockedIds = [...new Set([...cartProductIds, ...pendingItems.map((item) => item.productId)])];
  const locked = await tx
    .select({ id: products.id, priceCents: products.priceCents })
    .from(products)
    .where(inArray(products.id, lockedIds))
    .orderBy(asc(products.id))
    .for('update');
  const currentPrice = new Map(locked.map((row) => [row.id, row.priceCents]));

  const [applied] = await tx
    .select({ couponId: cartCoupons.couponId })
    .from(cartCoupons)
    .where(eq(cartCoupons.userId, userId));
  const appliedCouponId = applied?.couponId ?? null;

  // La expiración cuenta desde la primera reserva: reemplazar una pendiente viva no renueva el plazo,
  // así una cuenta no puede retener stock ni cupón recreando la orden.
  let inheritedExpiresAt: Date | null = null;

  if (pending) {
    const frozen = new Map(pendingItems.map((item) => [item.productId, item]));
    const sameCart =
      cart.length === pendingItems.length &&
      cart.every((line) => {
        const item = frozen.get(line.productId);
        return (
          item !== undefined &&
          item.qty === line.qty &&
          item.unitPriceCents === currentPrice.get(line.productId)
        );
      }) &&
      appliedCouponId === pending.couponId &&
      sameAddress(pending.shippingAddress, address.value);
    const sessionSettled = opts.sessionExpiredFor === pending.id;
    const payable = pending.providerSessionId !== null ? !sessionSettled : pending.recent;

    if (sameCart && !pending.expired && payable) {
      // Se compara contra el carrito crudo y antes de reconciliar: el stock que reservó esta misma
      // orden ya no figura como disponible y reconcileCart la vería como "sin stock".
      return ok({ kind: 'ready', orderId: pending.id, reused: true });
    }
    if (pending.providerSessionId !== null && !sessionSettled) {
      return ok({
        kind: 'needs_session_expiry',
        orderId: pending.id,
        providerSessionId: pending.providerSessionId,
      });
    }
    await releaseOrders(tx, [pending.id], pending.expired ? 'expired' : 'cancelled');
    if (!pending.expired) inheritedExpiresAt = pending.expiresAt;
  }

  // Estado de los productos después de la liberación y bajo lock: lo que se lea acá es lo que se reserva.
  const available = await tx
    .select({
      id: products.id,
      stock: products.stock,
      status: products.status,
      deletedAt: products.deletedAt,
    })
    .from(products)
    .where(inArray(products.id, cartProductIds));
  const byId = new Map(available.map((row) => [row.id, row]));
  const unavailable = cart.some((line) => {
    const product = byId.get(line.productId);
    return !product || product.status !== 'published' || product.deletedAt !== null;
  });
  const outOfStock = cart.some((line) => line.qty > (byId.get(line.productId)?.stock ?? 0));

  // reconcileCart saca del carrito lo que ya no se puede comprar y recalcula el cupón (vigencia,
  // tope, categoría y mínimo) con el mismo orderTotals que muestra /carrito. Esa limpieza se confirma
  // aunque el checkout se rechace.
  const totals = await reconcileCart(userId, tx, { lockProducts: true });
  if (unavailable) return err(appError('CART_CHANGED'));
  if (outOfStock) return err(appError('OUT_OF_STOCK'));
  const unchanged =
    totals.lines.length === cart.length &&
    totals.lines.every((line, index) => line.productId === cart[index]?.productId && line.qty === cart[index]?.qty);
  if (!unchanged) return err(appError('CART_CHANGED'));
  if (appliedCouponId !== null && totals.coupon?.id !== appliedCouponId) return err(appError('COUPON_INVALID'));

  if (totals.totalCents !== totals.subtotalCents - totals.discountCents || totals.discountCents < 0) {
    throw new Error('createOrder: totales inconsistentes');
  }
  if (totals.subtotalCents < MIN_CHARGE_CENTS || totals.totalCents < MIN_CHARGE_CENTS) {
    return err(appError('VALIDATION'));
  }
  if (totals.totalCents > MAX_ORDER_TOTAL_CENTS) return err(appError('ORDER_TOO_LARGE'));

  const [order] = await tx
    .insert(orders)
    .values({
      userId,
      status: 'pending',
      currency: STORE_CURRENCY,
      subtotalCents: totals.subtotalCents,
      discountCents: totals.discountCents,
      totalCents: totals.totalCents,
      couponId: totals.coupon?.id ?? null,
      shippingAddress: address.value,
      provider: env.PAYMENT_PROVIDER,
      expiresAt: inheritedExpiresAt ?? sql`now() + make_interval(mins => ${ORDER_TTL_MINUTES})`,
    })
    .returning({ id: orders.id });
  if (!order) throw new Error('createOrder: el insert de la orden no devolvió fila');

  await tx.insert(orderItems).values(
    totals.lines.map((line) => ({
      orderId: order.id,
      productId: line.productId,
      productName: line.name,
      unitPriceCents: line.unitPriceCents,
      qty: line.qty,
      lineTotalCents: line.lineTotalCents,
    })),
  );

  for (const line of totals.lines) {
    const reserved = await tx
      .update(products)
      .set({ stock: sql`${products.stock} - ${line.qty}`, updatedAt: sql`now()` })
      .where(
        and(
          eq(products.id, line.productId),
          sql`${products.stock} >= ${line.qty}`,
          eq(products.status, 'published'),
          isNull(products.deletedAt),
        ),
      )
      .returning({ id: products.id });
    if (reserved.length === 0) throw new Error('createOrder: reserva de stock sin fila bajo lock');
  }

  if (totals.coupon) {
    const consumed = await consumeCoupon(userId, tx, { couponId: totals.coupon.id, orderId: order.id });
    if (!consumed.ok) {
      logger.warn('coupon.rejected', { userId, reason: 'lost_at_checkout' });
      // La orden ya está insertada con descuento: solo un rollback completo la deshace.
      throw new CouponLostError();
    }
  }

  logger.info('order.created', { userId, orderId: order.id });
  return ok({ kind: 'ready', orderId: order.id, reused: false });
}

export async function createOrder(
  userId: string,
  opts: CreateOrderOptions = {},
): Promise<Result<CreateOrderOutcome, AppError>> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await db.transaction((tx) => createOrderTx(tx, userId, opts));
    } catch (cause) {
      if (cause instanceof CouponLostError) {
        await db.delete(cartCoupons).where(eq(cartCoupons.userId, userId));
        return err(appError('COUPON_INVALID'));
      }
      const code = pgErrorCode(cause);
      if (attempt === 0 && code !== null && RETRYABLE_PG_CODES.has(code)) continue;
      throw cause;
    }
  }
}

function safeCheckoutUrl(gateway: PaymentGateway, raw: string | null): string | null {
  if (raw === null || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (url.protocol !== 'https:' || !gateway.checkoutHosts.includes(url.host)) return null;
  return url.toString();
}

async function prepareOrder(
  userId: string,
  gateway: PaymentGateway,
  opts: CreateOrderOptions,
): Promise<Result<{ orderId: string }, AppError>> {
  let created = await createOrder(userId, opts);
  if (created.ok && created.value.kind === 'needs_session_expiry') {
    const stale = created.value;
    // La sesión vieja se vence en la pasarela antes de soltar su orden: si ya se pagó o está en
    // curso no se toca nada y el webhook decide.
    const expired = await gateway.expireSession(stale.providerSessionId, stale.orderId);
    if (!expired.ok) return err(appError('PAYMENT_UNAVAILABLE'));
    if (expired.value.state === 'complete') return err(appError('CONFLICT'));
    created = await createOrder(userId, { sessionExpiredFor: stale.orderId });
  }
  if (!created.ok) return created;
  if (created.value.kind !== 'ready') return err(appError('INTERNAL'));
  return ok({ orderId: created.value.orderId });
}

type CheckoutResult = Result<{ checkoutUrl: string }, AppError>;
type SessionAttempt = { retry: true; sessionExpiredFor: string } | { retry: false; result: CheckoutResult };

const done = (result: CheckoutResult): SessionAttempt => ({ retry: false, result });

async function pendingOrderForSession(userId: string, orderId: string) {
  const [order] = await db
    .select({
      id: orders.id,
      totalCents: orders.totalCents,
      currency: orders.currency,
      createdAt: orders.createdAt,
      providerSessionId: orders.providerSessionId,
    })
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId), eq(orders.status, 'pending')));
  return order ?? null;
}

async function resumeSession(
  gateway: PaymentGateway,
  orderId: string,
  providerSessionId: string,
): Promise<SessionAttempt> {
  const session = await gateway.getSession(providerSessionId, orderId);
  if (!session.ok) return done(err(appError('PAYMENT_UNAVAILABLE')));
  if (session.value.state === 'complete') return done(err(appError('CONFLICT')));
  if (session.value.state === 'expired') return { retry: true, sessionExpiredFor: orderId };
  const url = safeCheckoutUrl(gateway, session.value.checkoutUrl);
  return done(url ? ok({ checkoutUrl: url }) : err(appError('INTERNAL')));
}

async function attachSession(userId: string, orderId: string, gateway: PaymentGateway): Promise<SessionAttempt> {
  const order = await pendingOrderForSession(userId, orderId);
  if (!order) return done(err(appError('CONFLICT')));
  if (order.providerSessionId !== null) return resumeSession(gateway, order.id, order.providerSessionId);

  // Monto y moneda salen de la orden guardada. El vencimiento se deriva de created_at para que un
  // reintento mande exactamente los mismos parámetros bajo la misma clave de idempotencia.
  const session = await gateway.createSession({
    orderId: order.id,
    totalCents: order.totalCents,
    currency: order.currency,
    sessionExpiresAt: new Date(order.createdAt.getTime() + PROVIDER_SESSION_TTL_MINUTES * 60_000),
  });
  if (!session.ok) return done(err(appError('PAYMENT_UNAVAILABLE')));

  const url = safeCheckoutUrl(gateway, session.value.checkoutUrl);
  if (!url) {
    logger.error('checkout.untrusted_url', { orderId: order.id });
    return done(err(appError('INTERNAL')));
  }

  const attached = await db
    .update(orders)
    .set({ providerSessionId: session.value.providerSessionId })
    .where(and(eq(orders.id, order.id), eq(orders.status, 'pending'), isNull(orders.providerSessionId)))
    .returning({ id: orders.id });
  if (attached.length > 0) return done(ok({ checkoutUrl: url }));

  // Otra request adjuntó una sesión primero, o la orden dejó de estar pendiente.
  const current = await pendingOrderForSession(userId, orderId);
  if (current?.providerSessionId === session.value.providerSessionId) return done(ok({ checkoutUrl: url }));
  await gateway.expireSession(session.value.providerSessionId, order.id);
  if (!current || current.providerSessionId === null) return done(err(appError('CONFLICT')));
  return resumeSession(gateway, current.id, current.providerSessionId);
}

export async function startCheckout(
  userId: string,
  gateway: PaymentGateway = getPaymentGateway(),
): Promise<Result<{ checkoutUrl: string }, AppError>> {
  try {
    await sweepExpiredOrders(gateway);
    let opts: CreateOrderOptions = {};
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const prepared = await prepareOrder(userId, gateway, opts);
      if (!prepared.ok) return prepared;
      const session = await attachSession(userId, prepared.value.orderId, gateway);
      if (!session.retry) return session.result;
      opts = { sessionExpiredFor: session.sessionExpiredFor };
    }
    return err(appError('PAYMENT_UNAVAILABLE'));
  } catch (cause) {
    logger.error('checkout.failed', { userId, cause });
    return err(appError('INTERNAL'));
  }
}
