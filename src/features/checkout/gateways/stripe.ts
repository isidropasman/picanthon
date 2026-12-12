import 'server-only';
import Stripe from 'stripe';
import type {
  GatewayError,
  OrderForPayment,
  PaymentGateway,
  SessionState,
  WebhookEvent,
} from '@/features/checkout/payment-provider';
import { logger } from '@/lib/logger';
import { err, ok, type Result } from '@/lib/result';

type StripeGatewayConfig = {
  secretKey: string | undefined;
  webhookSecret: string | undefined;
  appUrl: string;
};

const PROVIDER = 'stripe' as const;
const PAYMENT_EVENTS = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded']);
const EXPIRED_EVENT = 'checkout.session.expired';

function toGatewayError(op: string, cause: unknown): GatewayError {
  const transient =
    cause instanceof Stripe.errors.StripeConnectionError ||
    cause instanceof Stripe.errors.StripeAPIError ||
    cause instanceof Stripe.errors.StripeRateLimitError;
  logger.error('gateway.error', { provider: PROVIDER, op, transient, cause });
  return { code: transient ? 'GATEWAY_UNAVAILABLE' : 'GATEWAY_REJECTED' };
}

const SESSION_STATES: readonly SessionState[] = ['open', 'expired', 'complete'];

function sessionState(status: string | null): SessionState | null {
  return SESSION_STATES.find((state) => state === status) ?? null;
}

function paymentIntentId(session: Stripe.Checkout.Session): string | null {
  const intent = session.payment_intent;
  if (typeof intent === 'string') return intent;
  return intent?.id ?? null;
}

function toWebhookEvent(event: Stripe.Event): WebhookEvent {
  if (event.type === EXPIRED_EVENT) {
    return {
      kind: 'session_expired',
      provider: PROVIDER,
      eventId: `${PROVIDER}:${event.id}`,
      eventType: event.type,
      providerSessionId: event.data.object.id,
    };
  }
  if (
    event.type !== 'checkout.session.completed' &&
    event.type !== 'checkout.session.async_payment_succeeded'
  ) {
    return { kind: 'ignored', eventType: event.type };
  }
  const session = event.data.object;
  const providerPaymentId = paymentIntentId(session);
  const orderRef = session.client_reference_id;
  return {
    kind: 'payment',
    confirmation: {
      provider: PROVIDER,
      eventId: `${PROVIDER}:${event.id}`,
      eventType: event.type,
      // status 'complete' solo no alcanza: una sesión completa puede seguir impaga.
      paid: session.mode === 'payment' && session.payment_status === 'paid' && providerPaymentId !== null,
      providerSessionId: typeof session.id === 'string' ? session.id : null,
      providerPaymentId,
      orderRef: orderRef !== null && orderRef === session.metadata?.order_id ? orderRef : null,
      amountCents: Number.isSafeInteger(session.amount_total) ? session.amount_total : null,
      currency: typeof session.currency === 'string' ? session.currency.toUpperCase() : null,
      accountId: event.account ?? null,
      livemode: event.livemode !== false || session.livemode !== false,
    },
  };
}

export function createStripeGateway(config: StripeGatewayConfig): PaymentGateway {
  let client: Stripe | null = null;

  function getClient(op: string): Result<Stripe, GatewayError> {
    if (!config.secretKey) {
      logger.error('gateway.unconfigured', { provider: PROVIDER, op });
      return err({ code: 'GATEWAY_UNAVAILABLE' });
    }
    client ??= new Stripe(config.secretKey, { maxNetworkRetries: 1, timeout: 10_000 });
    return ok(client);
  }

  async function retrieve(
    op: string,
    providerSessionId: string,
    orderId: string,
  ): Promise<Result<{ state: SessionState; checkoutUrl: string | null }, GatewayError>> {
    const stripe = getClient(op);
    if (!stripe.ok) return stripe;
    try {
      const session = await stripe.value.checkout.sessions.retrieve(providerSessionId);
      const state = sessionState(session.status);
      if (session.client_reference_id !== orderId || state === null) {
        logger.error('gateway.session_mismatch', { provider: PROVIDER, op, orderId });
        return err({ code: 'GATEWAY_REJECTED' });
      }
      return ok({ state, checkoutUrl: state === 'open' ? session.url : null });
    } catch (cause) {
      return err(toGatewayError(op, cause));
    }
  }

  return {
    provider: PROVIDER,
    checkoutHosts: ['checkout.stripe.com'],

    async createSession(order: OrderForPayment) {
      const stripe = getClient('createSession');
      if (!stripe.ok) return stripe;
      try {
        const session = await stripe.value.checkout.sessions.create(
          {
            mode: 'payment',
            // Solo tarjeta: con medios asíncronos `completed` llega antes de que la plata se mueva.
            allowed_payment_method_types: ['card'],
            line_items: [
              {
                quantity: 1,
                price_data: {
                  currency: order.currency.toLowerCase(),
                  unit_amount: order.totalCents,
                  product_data: { name: `Pedido ${order.orderId.slice(0, 8)}` },
                },
              },
            ],
            client_reference_id: order.orderId,
            metadata: { order_id: order.orderId },
            success_url: `${config.appUrl}/checkout/retorno?pedido=${order.orderId}`,
            cancel_url: `${config.appUrl}/checkout`,
            expires_at: Math.floor(order.sessionExpiresAt.getTime() / 1000),
          },
          { idempotencyKey: order.orderId },
        );
        if (!session.url) {
          logger.error('gateway.session_without_url', { provider: PROVIDER, orderId: order.orderId });
          return err({ code: 'GATEWAY_REJECTED' });
        }
        return ok({ providerSessionId: session.id, checkoutUrl: session.url });
      } catch (cause) {
        return err(toGatewayError('createSession', cause));
      }
    },

    getSession(providerSessionId, orderId) {
      return retrieve('getSession', providerSessionId, orderId);
    },

    async expireSession(providerSessionId, orderId) {
      const stripe = getClient('expireSession');
      if (!stripe.ok) return stripe;
      try {
        await stripe.value.checkout.sessions.expire(providerSessionId);
        return ok({ state: 'expired' });
      } catch (cause) {
        // expire solo acepta sesiones abiertas: si se completó en el medio, la relectura lo dice.
        const after = await retrieve('expireSession', providerSessionId, orderId);
        if (after.ok && after.value.state !== 'open') return ok({ state: after.value.state });
        return err(toGatewayError('expireSession', cause));
      }
    },

    verifyWebhook({ rawBody, headers }) {
      const signature = headers.get('stripe-signature');
      if (!signature) return err('MISSING_SIGNATURE');
      if (!config.webhookSecret) return err('NOT_CONFIGURED');
      let event: Stripe.Event;
      try {
        event = Stripe.webhooks.constructEvent(rawBody, signature, config.webhookSecret);
      } catch {
        return err('BAD_SIGNATURE');
      }
      if (typeof event.id !== 'string' || typeof event.type !== 'string') return err('MALFORMED');
      if (PAYMENT_EVENTS.has(event.type) || event.type === EXPIRED_EVENT) {
        const object: unknown = event.data?.object;
        if (typeof object !== 'object' || object === null || !('id' in object) || typeof object.id !== 'string') {
          return err('MALFORMED');
        }
      }
      return ok({ provider: PROVIDER, event: toWebhookEvent(event) });
    },

    async resolveNotification(notification) {
      return ok(notification.event);
    },
  };
}
