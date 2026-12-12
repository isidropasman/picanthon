import 'server-only';
import { env } from '@/env';
import { createStripeGateway } from '@/features/checkout/gateways/stripe';
import type { Result } from '@/lib/result';

export type PaymentProviderName = 'stripe';

export type GatewayError = { code: 'GATEWAY_UNAVAILABLE' | 'GATEWAY_REJECTED' };
export type WebhookRejection = 'MISSING_SIGNATURE' | 'BAD_SIGNATURE' | 'MALFORMED' | 'NOT_CONFIGURED';
// complete = pagada o con pago en curso
export type SessionState = 'open' | 'expired' | 'complete';

export type OrderForPayment = {
  orderId: string;
  totalCents: number;
  currency: string;
  sessionExpiresAt: Date;
};

export type PaymentConfirmation = {
  provider: PaymentProviderName;
  eventId: string;
  eventType: string;
  paid: boolean;
  providerSessionId: string | null;
  providerPaymentId: string | null;
  orderRef: string | null;
  amountCents: number | null;
  currency: string | null;
  accountId: string | null;
  livemode: boolean;
};

export type SessionExpiredEvent = {
  provider: PaymentProviderName;
  eventId: string;
  eventType: string;
  providerSessionId: string;
};

export type WebhookEvent =
  | { kind: 'payment'; confirmation: PaymentConfirmation }
  | ({ kind: 'session_expired' } & SessionExpiredEvent)
  | { kind: 'ignored'; eventType: string };

export type VerifiedNotification = { provider: PaymentProviderName; event: WebhookEvent };

export type WebhookInput = { rawBody: string; headers: Headers; url: URL };

export interface PaymentGateway {
  readonly provider: PaymentProviderName;
  readonly checkoutHosts: readonly string[];
  createSession(
    order: OrderForPayment,
  ): Promise<Result<{ providerSessionId: string; checkoutUrl: string }, GatewayError>>;
  getSession(
    providerSessionId: string,
    orderId: string,
  ): Promise<Result<{ state: SessionState; checkoutUrl: string | null }, GatewayError>>;
  expireSession(
    providerSessionId: string,
    orderId: string,
  ): Promise<Result<{ state: 'expired' | 'complete' }, GatewayError>>;
  /** Criptografía local con el secreto de env. Sin red. No lee nada del request para decidir contra qué verificar. */
  verifyWebhook(input: WebhookInput): Result<VerifiedNotification, WebhookRejection>;
  resolveNotification(notification: VerifiedNotification): Promise<Result<WebhookEvent, GatewayError>>;
}

let gateway: PaymentGateway | null = null;

export function getPaymentGateway(): PaymentGateway {
  gateway ??= createStripeGateway({
    secretKey: env.PAYMENT_SECRET_KEY,
    webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
    appUrl: env.APP_URL,
  });
  return gateway;
}
