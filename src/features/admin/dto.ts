import type { ProductCategory, ShippingAddress } from '@/db/schema';
import type { OrderStatus } from '@/features/admin/schemas';
import type { ProductDetailDto } from '@/features/catalog/dto';

export type ProductStatus = 'draft' | 'published';

export type AdminProductDto = ProductDetailDto & { status: ProductStatus; updatedAt: Date };

export type AdminProductPageDto = {
  items: AdminProductDto[];
  page: number;
  totalPages: number;
  total: number;
};

export type ProductAuditSnapshot = {
  name: string;
  priceCents: number;
  stock: number;
  category: ProductCategory;
  status: ProductStatus;
  imageUrl: string;
};

export type ProductAuditAction =
  | 'product.create'
  | 'product.update'
  | 'product.price_change'
  | 'product.delete';

export type AuditEntryDto = {
  id: string;
  actorUserId: string;
  action: string;
  before: ProductAuditSnapshot | null;
  after: ProductAuditSnapshot | null;
  createdAt: Date;
};

export type AdminOrderRowDto = {
  id: string;
  userId: string;
  status: OrderStatus;
  totalCents: number;
  currency: string;
  createdAt: Date;
  paidAt: Date | null;
};

export type AdminOrderPageDto = {
  items: AdminOrderRowDto[];
  page: number;
  totalPages: number;
  total: number;
};

export type AdminOrderItemDto = {
  productName: string;
  unitPriceCents: number;
  qty: number;
  lineTotalCents: number;
};

export type AdminOrderDto = AdminOrderRowDto & {
  subtotalCents: number;
  discountCents: number;
  shippingAddress: ShippingAddress;
  provider: 'stripe' | 'mercadopago' | 'talo';
  items: AdminOrderItemDto[];
};
