import type { ShippingAddress } from '@/db/schema';

export type OrderStatusView = 'pending' | 'paid' | 'cancelled' | 'expired';

export type OrderSummaryDto = {
  id: string;
  createdAt: string;
  status: OrderStatusView;
  totalCents: number;
  currency: string;
  itemCount: number;
};

export type OrderItemDto = {
  productName: string;
  unitPriceCents: number;
  qty: number;
  lineTotalCents: number;
};

export type OrderDetailDto = OrderSummaryDto & {
  paidAt: string | null;
  subtotalCents: number;
  discountCents: number;
  shippingAddress: ShippingAddress;
  items: OrderItemDto[];
};
