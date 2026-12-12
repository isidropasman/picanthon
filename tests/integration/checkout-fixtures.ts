import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import Stripe from 'stripe';
import { db } from '@/db/client';
import {
  cartCoupons,
  cartItems,
  coupons,
  orders,
  products,
  profiles,
  type ProductCategory,
  type ShippingAddress,
} from '@/db/schema';
import { createStripeGateway } from '@/features/checkout/gateways/stripe';
import type { PaymentGateway, SessionState, WebhookInput } from '@/features/checkout/payment-provider';
import { err, ok } from '@/lib/result';

export const WEBHOOK_SECRET = 'whsec_test_placeholder';
const WEBHOOK_URL = 'http://localhost:3000/api/webhooks/pagos';

export const ADDRESS: ShippingAddress = {
  fullName: 'Ada Lovelace',
  street: 'Av. Siempre Viva 742',
  city: 'Rosario',
  province: 'Santa Fe',
  postalCode: 'S2000',
};

export async function resetDb(): Promise<void> {
  await db.execute(sql`
    truncate table payment_events, coupon_redemptions, order_items, orders, cart_coupons, cart_items,
                   coupons, reviews, profiles, audit_log, products
    restart identity cascade
  `);
}

export async function makeProduct(
  overrides: Partial<{
    name: string;
    priceCents: number;
    stock: number;
    category: ProductCategory;
    status: 'draft' | 'published';
  }> = {},
): Promise<string> {
  const [row] = await db
    .insert(products)
    .values({
      name: `Agente ${randomUUID().slice(0, 8)}`,
      description: 'Agente de prueba',
      priceCents: 150_000,
      stock: 5,
      category: 'picante',
      imageUrl: '/products/test.webp',
      status: 'published',
      ...overrides,
    })
    .returning({ id: products.id });
  if (!row) throw new Error('makeProduct: sin fila');
  return row.id;
}

export async function makeProfile(userId: string, address: ShippingAddress = ADDRESS): Promise<void> {
  await db.insert(profiles).values({ userId, ...address });
}

export async function putInCart(userId: string, productId: string, qty = 1): Promise<void> {
  await db
    .insert(cartItems)
    .values({ userId, productId, qty })
    .onConflictDoUpdate({ target: [cartItems.userId, cartItems.productId], set: { qty } });
}

export async function makeCoupon(
  overrides: Partial<{
    type: 'percent' | 'fixed';
    value: number;
    maxRedemptions: number;
    category: ProductCategory | null;
    minSubtotalCents: number;
  }> = {},
): Promise<string> {
  const [row] = await db
    .insert(coupons)
    .values({
      code: `TEST-${randomUUID().slice(0, 8).toUpperCase()}`,
      type: 'percent',
      value: 10,
      maxRedemptions: 100,
      expiresAt: new Date(Date.now() + 86_400_000),
      ...overrides,
    })
    .returning({ id: coupons.id });
  if (!row) throw new Error('makeCoupon: sin fila');
  return row.id;
}

export async function applyCoupon(userId: string, couponId: string): Promise<void> {
  await db.insert(cartCoupons).values({ userId, couponId });
}

export async function stockOf(productId: string): Promise<number> {
  const [row] = await db.select({ stock: products.stock }).from(products).where(eq(products.id, productId));
  if (!row) throw new Error('stockOf: producto inexistente');
  return row.stock;
}

export async function redeemedCount(couponId: string): Promise<number> {
  const [row] = await db.select({ n: coupons.redeemedCount }).from(coupons).where(eq(coupons.id, couponId));
  if (!row) throw new Error('redeemedCount: cupón inexistente');
  return row.n;
}

export async function ordersOf(userId: string) {
  return db.select().from(orders).where(eq(orders.userId, userId)).orderBy(orders.createdAt);
}

export async function orderById(orderId: string) {
  const [row] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!row) throw new Error('orderById: orden inexistente');
  return row;
}

export async function backdateOrder(orderId: string, minutesAgo: number): Promise<void> {
  await db
    .update(orders)
    .set({ expiresAt: sql`now() - make_interval(mins => ${minutesAgo})` })
    .where(eq(orders.id, orderId));
}

type FakeSession = { orderId: string; state: SessionState; totalCents: number; currency: string };

export type FakeGateway = PaymentGateway & {
  sessions: Map<string, FakeSession>;
  created: number;
  failCreate: boolean;
  failExpire: boolean;
  sessionFor(orderId: string): string;
};

// Solo reemplaza las llamadas de red. La verificación de firma es la real del adaptador de Stripe.
export function fakeGateway(webhookSecret: string | undefined = WEBHOOK_SECRET): FakeGateway {
  const real = createStripeGateway({ secretKey: undefined, webhookSecret, appUrl: 'http://localhost:3000' });
  const sessions = new Map<string, FakeSession>();
  const gateway: FakeGateway = {
    provider: real.provider,
    checkoutHosts: real.checkoutHosts,
    verifyWebhook: real.verifyWebhook,
    resolveNotification: real.resolveNotification,
    sessions,
    created: 0,
    failCreate: false,
    failExpire: false,
    sessionFor(orderId) {
      for (const [id, session] of sessions) if (session.orderId === orderId) return id;
      throw new Error('sessionFor: la orden no tiene sesión');
    },
    async createSession(order) {
      if (gateway.failCreate) return err({ code: 'GATEWAY_UNAVAILABLE' });
      const id = `cs_test_${order.orderId}`;
      if (!sessions.has(id)) {
        gateway.created += 1;
        sessions.set(id, {
          orderId: order.orderId,
          state: 'open',
          totalCents: order.totalCents,
          currency: order.currency,
        });
      }
      return ok({ providerSessionId: id, checkoutUrl: `https://checkout.stripe.com/c/pay/${id}` });
    },
    async getSession(id, orderId) {
      const session = sessions.get(id);
      if (!session || session.orderId !== orderId) return err({ code: 'GATEWAY_REJECTED' });
      return ok({
        state: session.state,
        checkoutUrl: session.state === 'open' ? `https://checkout.stripe.com/c/pay/${id}` : null,
      });
    },
    async expireSession(id) {
      if (gateway.failExpire) throw new Error('pasarela caída');
      const session = sessions.get(id);
      if (!session) return err({ code: 'GATEWAY_REJECTED' });
      if (session.state === 'complete') return ok({ state: 'complete' });
      session.state = 'expired';
      return ok({ state: 'expired' });
    },
  };
  return gateway;
}

export function signed(
  payload: unknown,
  opts: { secret?: string; timestamp?: number; signature?: string | null } = {},
): WebhookInput {
  const rawBody = JSON.stringify(payload);
  const headers = new Headers({ 'content-type': 'application/json' });
  if (opts.signature !== null) {
    headers.set(
      'stripe-signature',
      opts.signature ??
        Stripe.webhooks.generateTestHeaderString({
          payload: rawBody,
          secret: opts.secret ?? WEBHOOK_SECRET,
          timestamp: opts.timestamp,
        }),
    );
  }
  return { rawBody, headers, url: new URL(WEBHOOK_URL) };
}

export function sessionEvent(
  input: {
    type?: string;
    eventId?: string;
    sessionId: string;
    orderId: string;
    amountTotal: number;
    currency?: string;
    paymentIntent?: string | null;
    paymentStatus?: string;
    livemode?: boolean;
    account?: string;
    metadataOrderId?: string;
  },
): Record<string, unknown> {
  return {
    id: input.eventId ?? `evt_${randomUUID()}`,
    object: 'event',
    type: input.type ?? 'checkout.session.completed',
    livemode: input.livemode ?? false,
    created: Math.floor(Date.now() / 1000),
    ...(input.account ? { account: input.account } : {}),
    data: {
      object: {
        id: input.sessionId,
        object: 'checkout.session',
        mode: 'payment',
        status: 'complete',
        payment_status: input.paymentStatus ?? 'paid',
        client_reference_id: input.orderId,
        metadata: { order_id: input.metadataOrderId ?? input.orderId },
        amount_total: input.amountTotal,
        currency: input.currency ?? 'ars',
        payment_intent: input.paymentIntent === undefined ? `pi_${randomUUID()}` : input.paymentIntent,
        livemode: input.livemode ?? false,
      },
    },
  };
}
