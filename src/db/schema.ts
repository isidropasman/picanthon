import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export const PRODUCT_CATEGORIES = ['faraday', 'safe-u', 'picante', 'fardo', 'talo-pay'] as const;
export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

export type ShippingAddress = {
  fullName: string;
  street: string;
  city: string;
  province: string;
  postalCode: string;
};

export const productStatus = pgEnum('product_status', ['draft', 'published']);
export const orderStatus = pgEnum('order_status', ['pending', 'paid', 'cancelled', 'expired']);
export const couponType = pgEnum('coupon_type', ['percent', 'fixed']);
export const paymentProvider = pgEnum('payment_provider', ['stripe', 'mercadopago', 'talo']);

const ts = (name: string) => timestamp(name, { withTimezone: true });
const cents = (name: string) => bigint(name, { mode: 'number' });

export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description').notNull(),
    priceCents: integer('price_cents').notNull(),
    stock: integer('stock').notNull(),
    category: text('category').$type<ProductCategory>().notNull(),
    imageUrl: text('image_url').notNull(),
    status: productStatus('status').notNull().default('draft'),
    deletedAt: ts('deleted_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('products_price_range', sql`${t.priceCents} between 1 and 100000000`),
    check('products_stock_nonneg', sql`${t.stock} >= 0`),
    check('products_name_len', sql`char_length(${t.name}) between 1 and 120`),
    check('products_description_len', sql`char_length(${t.description}) <= 2000`),
    // Blob del store (subidas del admin) o un asset propio bajo /products/ (imágenes del seed).
    check(
      'products_image_url_shape',
      sql`${t.imageUrl} ~ '^(https://[a-z0-9.-]+/products/[0-9a-f-]{36}\\.webp|/products/[a-z0-9-]{1,80}\\.(webp|png|jpg|svg))$'`,
    ),
    index('products_public_idx').on(t.status, t.deletedAt),
    index('products_category_idx').on(t.category),
  ],
);

export const profiles = pgTable(
  'profiles',
  {
    userId: text('user_id').primaryKey(),
    fullName: varchar('full_name', { length: 120 }).notNull(),
    street: varchar('street', { length: 160 }).notNull(),
    city: varchar('city', { length: 80 }).notNull(),
    province: varchar('province', { length: 80 }).notNull(),
    postalCode: varchar('postal_code', { length: 12 }).notNull(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('profiles_full_name_nonblank', sql`char_length(btrim(${t.fullName})) >= 1`),
    check('profiles_street_nonblank', sql`char_length(btrim(${t.street})) >= 1`),
    check('profiles_city_nonblank', sql`char_length(btrim(${t.city})) >= 1`),
    check('profiles_province_nonblank', sql`char_length(btrim(${t.province})) >= 1`),
    check('profiles_postal_code_format', sql`${t.postalCode} ~ '^[A-Z0-9]{4,8}$'`),
  ],
);

export const cartItems = pgTable(
  'cart_items',
  {
    userId: text('user_id').notNull(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    qty: integer('qty').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.productId] }),
    check('cart_items_qty_range', sql`${t.qty} between 1 and 10`),
  ],
);

export const coupons = pgTable(
  'coupons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: varchar('code', { length: 40 }).notNull(),
    type: couponType('type').notNull(),
    value: integer('value').notNull(),
    minSubtotalCents: cents('min_subtotal_cents').notNull().default(0),
    category: text('category').$type<ProductCategory>(),
    maxRedemptions: integer('max_redemptions').notNull(),
    redeemedCount: integer('redeemed_count').notNull().default(0),
    expiresAt: ts('expires_at').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('coupons_code_unique').on(t.code),
    check('coupons_code_normalized', sql`${t.code} = upper(btrim(${t.code}))`),
    check('coupons_code_format', sql`${t.code} ~ '^[A-Z0-9-]{4,40}$'`),
    check('coupons_value_positive', sql`${t.value} > 0`),
    check('coupons_percent_max', sql`${t.type} <> 'percent' or ${t.value} <= 100`),
    check('coupons_min_subtotal_nonneg', sql`${t.minSubtotalCents} >= 0`),
    check('coupons_max_redemptions_positive', sql`${t.maxRedemptions} > 0`),
    check('coupons_redeemed_range', sql`${t.redeemedCount} between 0 and ${t.maxRedemptions}`),
  ],
);

export const cartCoupons = pgTable('cart_coupons', {
  userId: text('user_id').primaryKey(),
  couponId: uuid('coupon_id')
    .notNull()
    .references(() => coupons.id, { onDelete: 'restrict' }),
  appliedAt: ts('applied_at').notNull().defaultNow(),
});

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull(),
    status: orderStatus('status').notNull().default('pending'),
    currency: varchar('currency', { length: 3 }).notNull(),
    subtotalCents: cents('subtotal_cents').notNull(),
    discountCents: cents('discount_cents').notNull().default(0),
    totalCents: cents('total_cents').notNull(),
    couponId: uuid('coupon_id').references(() => coupons.id, { onDelete: 'restrict' }),
    shippingAddress: jsonb('shipping_address').$type<ShippingAddress>().notNull(),
    provider: paymentProvider('provider').notNull(),
    providerSessionId: text('provider_session_id'),
    providerPaymentId: text('provider_payment_id'),
    createdAt: ts('created_at').notNull().defaultNow(),
    expiresAt: ts('expires_at').notNull(),
    paidAt: ts('paid_at'),
    closedAt: ts('closed_at'),
  },
  (t) => [
    uniqueIndex('orders_provider_session_unique').on(t.providerSessionId),
    uniqueIndex('orders_provider_payment_unique').on(t.providerPaymentId),
    uniqueIndex('orders_one_pending_per_user')
      .on(t.userId)
      .where(sql`${t.status} = 'pending'`),
    index('orders_user_created_idx').on(t.userId, t.createdAt),
    check('orders_amounts_nonneg', sql`${t.subtotalCents} > 0 and ${t.discountCents} >= 0`),
    check('orders_discount_le_subtotal', sql`${t.discountCents} <= ${t.subtotalCents}`),
    check('orders_total_consistent', sql`${t.totalCents} = ${t.subtotalCents} - ${t.discountCents}`),
    check('orders_total_positive', sql`${t.totalCents} > 0`),
    check(
      'orders_currency_upper',
      sql`${t.currency} = upper(${t.currency}) and char_length(${t.currency}) = 3`,
    ),
    check('orders_paid_has_timestamp', sql`(${t.status} = 'paid') = (${t.paidAt} is not null)`),
    check('orders_paid_has_payment', sql`${t.status} <> 'paid' or ${t.providerPaymentId} is not null`),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    productName: varchar('product_name', { length: 120 }).notNull(),
    unitPriceCents: integer('unit_price_cents').notNull(),
    qty: integer('qty').notNull(),
    lineTotalCents: cents('line_total_cents').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.orderId, t.productId] }),
    check('order_items_qty_range', sql`${t.qty} between 1 and 10`),
    check('order_items_price_positive', sql`${t.unitPriceCents} > 0`),
    check('order_items_line_total', sql`${t.lineTotalCents} = ${t.unitPriceCents}::bigint * ${t.qty}`),
  ],
);

export const couponRedemptions = pgTable(
  'coupon_redemptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    couponId: uuid('coupon_id')
      .notNull()
      .references(() => coupons.id, { onDelete: 'restrict' }),
    userId: text('user_id').notNull(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('coupon_redemptions_coupon_user_unique').on(t.couponId, t.userId),
    uniqueIndex('coupon_redemptions_order_unique').on(t.orderId),
  ],
);

export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    userId: text('user_id').notNull(),
    authorName: varchar('author_name', { length: 120 }).notNull(),
    body: text('body').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('reviews_product_user_unique').on(t.productId, t.userId),
    index('reviews_product_created_idx').on(t.productId, t.createdAt),
    check('reviews_body_len', sql`char_length(${t.body}) between 1 and 2000`),
  ],
);

export const paymentEvents = pgTable('payment_events', {
  // `<provider>:<id del evento de la pasarela>`
  eventId: text('event_id').primaryKey(),
  provider: paymentProvider('provider').notNull(),
  eventType: text('event_type').notNull(),
  orderId: uuid('order_id').references(() => orders.id, { onDelete: 'restrict' }),
  outcome: text('outcome').notNull(),
  providerPaymentId: text('provider_payment_id'),
  receivedAt: ts('received_at').notNull().defaultNow(),
});

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorUserId: text('actor_user_id').notNull(),
    // 'product.create' | 'product.update' | 'product.price_change' | 'product.delete' | 'review.delete'
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: uuid('entity_id').notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('audit_log_entity_idx').on(t.entity, t.entityId, t.createdAt)],
);
