import type { ProductCategory } from '@/db/schema';

export type ProductCardDto = {
  id: string;
  name: string;
  priceCents: number;
  imageUrl: string;
  category: ProductCategory;
  inStock: boolean;
};

export type CatalogPageDto = {
  items: ProductCardDto[];
  page: number;
  totalPages: number;
  total: number;
};

export type ProductDetailDto = {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  stock: number;
  imageUrl: string;
  category: ProductCategory;
};
