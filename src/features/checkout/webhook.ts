import 'server-only';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db, type Tx } from '@/db/client';
import { cartCoupons, cartItems, orderItems, orders, paymentEvents } from '@/db/schema';
import { env } from '@/env';
import { releaseOrders } from '@/features/checkout/create-order';
import {
  getPaymentGateway,
  type PaymentConfirmation,
  type PaymentGateway,
  type SessionExpiredEvent,
  type WebhookInput,
} from '@/features/checkout/payment-provider';
import { logger } from '@/lib/logger';

export type WebhookOutcome =
  | 'applied'
  | 'already_applied'
  | 'duplicate'
  | 'ignored'
  | 'not_paid'
  | 'session_expired_applied'
  | 'bad_signature'
  | 'order_not_found'
  | 'order_mismatch'
  | 'wrong_account'
  | 'amount_mismatch'
  | 'currency_mismatch'
  | 'order_not_pending'
  | 'payment_reused'
  | 'gateway_unavailable'
  | 'internal_error';

export type WebhookSettlement = { outcome: WebhookOutcome; orderId: string | null };

type EventRef = { provider: 'stripe'; eventId: string; eventType: string };

// Primer paso de toda aplicación: si el evento ya está registrado no se procesa de nuevo. La fila
// vive en la misma transacción, así que un fallo posterior la revierte y la pasarela reintenta.
async function registerEvent(tx: Tx, event: EventRef, providerPaymentId: string | null): Promise<boolean> {
  const inserted = await tx
    .insert(paymentEvents)
    .values({
      eventId: event.eventId,
      provider: event.provider,
      eventType: event.eventType,
      outcome: 'processing',
      providerPaymentId,
    })
    .onConflictDoNothing({ target: paymentEvents.eventId })
    .returning({ eventId: paymentEvents.eventId });
  return inserted.length > 0;
}

async function closeEvent(
  tx: Tx,
  eventId: string,
  outcome: WebhookOutcome,
  orderId: string | null,
): Promise<WebhookSettlement> {
  await tx.update(paymentEvents).set({ outcome, orderId }).where(eq(paymentEvents.eventId, eventId));
  return { outcome, orderId };
}

export async function applyPayment(tx: Tx, c: PaymentConfirmation): Promise<WebhookSettlement> {
  if (!(await registerEvent(tx, c, c.providerPaymentId))) return { outcome: 'duplicate', orderId: null };

  if (!c.paid || c.providerPaymentId === null) return closeEvent(tx, c.eventId, 'not_paid', null);
  if (c.providerSessionId === null) return closeEvent(tx, c.eventId, 'order_not_found', null);

  // La orden se resuelve por el id de sesión que guardamos al crearla y que viene dentro del evento
  // firmado; nunca por cookie, query string ni un id suelto del body.
  const [order] = await tx
    .select({
      id: orders.id,
      userId: orders.userId,
      status: orders.status,
      currency: orders.currency,
      totalCents: orders.totalCents,
      couponId: orders.couponId,
      providerPaymentId: orders.providerPaymentId,
    })
    .from(orders)
    .where(and(eq(orders.provider, c.provider), eq(orders.providerSessionId, c.providerSessionId)))
    .for('update');
  if (!order) return closeEvent(tx, c.eventId, 'order_not_found', null);
  if (c.orderRef !== order.id) return closeEvent(tx, c.eventId, 'order_mismatch', order.id);

  if (c.livemode !== false) return closeEvent(tx, c.eventId, 'wrong_account', order.id);
  if (c.accountId !== null && c.accountId !== env.PAYMENT_ACCOUNT_ID) {
    return closeEvent(tx, c.eventId, 'wrong_account', order.id);
  }

  if (c.currency !== order.currency) return closeEvent(tx, c.eventId, 'currency_mismatch', order.id);
  if (c.amountCents !== order.totalCents) return closeEvent(tx, c.eventId, 'amount_mismatch', order.id);

  if (order.status === 'paid' && order.providerPaymentId === c.providerPaymentId) {
    return closeEvent(tx, c.eventId, 'already_applied', order.id);
  }
  if (order.status !== 'pending') return closeEvent(tx, c.eventId, 'order_not_pending', order.id);

  const [reused] = await tx
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.providerPaymentId, c.providerPaymentId))
    .limit(1);
  if (reused) return closeEvent(tx, c.eventId, 'payment_reused', order.id);

  const paid = await tx
    .update(orders)
    .set({ status: 'paid', paidAt: sql`now()`, providerPaymentId: c.providerPaymentId })
    .where(and(eq(orders.id, order.id), eq(orders.status, 'pending')))
    .returning({ id: orders.id });
  if (paid.length === 0) return closeEvent(tx, c.eventId, 'order_not_pending', order.id);

  // Solo las líneas compradas: lo que el usuario agregó después de iniciar el pago queda en el carrito.
  await tx.delete(cartItems).where(
    and(
      eq(cartItems.userId, order.userId),
      inArray(
        cartItems.productId,
        tx.select({ productId: orderItems.productId }).from(orderItems).where(eq(orderItems.orderId, order.id)),
      ),
    ),
  );
  if (order.couponId !== null) {
    await tx
      .delete(cartCoupons)
      .where(and(eq(cartCoupons.userId, order.userId), eq(cartCoupons.couponId, order.couponId)));
  }
  return closeEvent(tx, c.eventId, 'applied', order.id);
}

export async function applySessionExpired(tx: Tx, e: SessionExpiredEvent): Promise<WebhookSettlement> {
  if (!(await registerEvent(tx, e, null))) return { outcome: 'duplicate', orderId: null };

  const [order] = await tx
    .select({ id: orders.id })
    .from(orders)
    .where(and(eq(orders.provider, e.provider), eq(orders.providerSessionId, e.providerSessionId)))
    .for('update');
  if (!order) return closeEvent(tx, e.eventId, 'order_not_found', null);

  const released = await releaseOrders(tx, [order.id], 'expired');
  return closeEvent(tx, e.eventId, released.length > 0 ? 'session_expired_applied' : 'order_not_pending', order.id);
}

function logSettlement(
  eventId: string,
  providerPaymentId: string | null,
  paidEvent: boolean,
  { outcome, orderId }: WebhookSettlement,
): void {
  switch (outcome) {
    case 'applied':
      logger.info('order.paid', { orderId, eventId });
      return;
    case 'duplicate':
    case 'already_applied':
      logger.warn('webhook.duplicate', { eventId, orderId });
      return;
    case 'order_not_pending':
      // Plata cobrada sobre una orden cerrada: no revive, se reembolsa a mano desde el panel.
      if (paidEvent) logger.error('payment.orphaned', { orderId, providerPaymentId, eventId });
      return;
    case 'not_paid':
    case 'session_expired_applied':
      return;
    default:
      logger.warn('webhook.rejected', { reason: outcome, orderId, eventId });
  }
}

export async function handlePaymentWebhook(
  input: WebhookInput,
  gateway: PaymentGateway = getPaymentGateway(),
): Promise<{ status: 200 | 400 | 500 | 503; outcome: WebhookOutcome }> {
  const verified = gateway.verifyWebhook(input);
  if (!verified.ok) {
    // Sin secreto configurado no hay contra qué verificar: se rechaza todo, con la misma respuesta
    // que una firma inválida. La pasarela reintenta cualquier respuesta que no sea 2xx.
    if (verified.error === 'NOT_CONFIGURED') logger.error('webhook.unconfigured', { provider: gateway.provider });
    logger.warn('webhook.rejected', { reason: verified.error.toLowerCase() });
    return { status: 400, outcome: 'bad_signature' };
  }

  const resolved = await gateway.resolveNotification(verified.value);
  if (!resolved.ok) {
    logger.warn('webhook.rejected', { reason: 'gateway_unavailable' });
    return { status: 503, outcome: 'gateway_unavailable' };
  }
  const event = resolved.value;
  if (event.kind === 'ignored') return { status: 200, outcome: 'ignored' };

  const eventId = event.kind === 'payment' ? event.confirmation.eventId : event.eventId;
  try {
    const settlement = await db.transaction((tx) =>
      event.kind === 'payment' ? applyPayment(tx, event.confirmation) : applySessionExpired(tx, event),
    );
    logSettlement(
      eventId,
      event.kind === 'payment' ? event.confirmation.providerPaymentId : null,
      event.kind === 'payment',
      settlement,
    );
    return { status: 200, outcome: settlement.outcome };
  } catch (cause) {
    logger.error('webhook.failed', { eventId, cause });
    return { status: 500, outcome: 'internal_error' };
  }
}
