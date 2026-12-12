'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  adjustProductStock,
  changeProductPrice,
  createProduct,
  softDeleteProduct,
  updateProduct,
} from '@/features/admin/products-dal';
import {
  adjustProductStockSchema,
  changeProductPriceSchema,
  createProductSchema,
  deleteProductSchema,
  MAX_UPLOAD_BYTES,
  updateProductSchema,
  uploadProductImageSchema,
} from '@/features/admin/schemas';
import { processImage, resolveProductImage, storeProductImage } from '@/features/admin/uploads';
import { appError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { err } from '@/lib/result';
import { adminAction } from '@/lib/safe-action';

// Todas las páginas son dinámicas: alcanza con invalidar el árbol para que catálogo y admin se refresquen.
const refreshStore = () => revalidatePath('/', 'layout');

export const uploadProductImageAction = adminAction
  .metadata({ name: 'admin.product.upload_image', limit: 'admin.upload' })
  .inputSchema(uploadProductImageSchema)
  .action(async ({ parsedInput: { file } }) => {
    const reject = (reason: string) => {
      logger.warn('upload.rejected', { reason, size: file.size });
      return err(appError('UPLOAD_REJECTED'));
    };
    // file.name y file.type no se leen en ningún punto: los controla el cliente.
    if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) return reject('size');
    const processed = await processImage(Buffer.from(await file.arrayBuffer()));
    if (!processed.ok) return reject(processed.error.reason);
    return storeProductImage(processed.value.bytes);
  });

export const createProductAction = adminAction
  .metadata({ name: 'admin.product.create', limit: 'admin.mutate' })
  .inputSchema(createProductSchema)
  .action(async ({ parsedInput, ctx }) => {
    const image = await resolveProductImage(parsedInput.imageId);
    if (!image.ok) return image;
    const result = await createProduct(ctx.user, {
      name: parsedInput.name,
      description: parsedInput.description,
      priceCents: parsedInput.price,
      stock: parsedInput.stock,
      category: parsedInput.category,
      status: parsedInput.status,
      imageUrl: image.value.url,
    });
    if (result.ok) refreshStore();
    return result;
  });

export const updateProductAction = adminAction
  .metadata({ name: 'admin.product.update', limit: 'admin.mutate' })
  .inputSchema(updateProductSchema)
  .action(async ({ parsedInput, ctx }) => {
    let imageUrl: string | undefined;
    if (parsedInput.imageId) {
      const image = await resolveProductImage(parsedInput.imageId);
      if (!image.ok) return image;
      imageUrl = image.value.url;
    }
    const result = await updateProduct(ctx.user, {
      id: parsedInput.id,
      name: parsedInput.name,
      description: parsedInput.description,
      category: parsedInput.category,
      status: parsedInput.status,
      imageUrl,
    });
    if (result.ok) refreshStore();
    return result;
  });

export const changeProductPriceAction = adminAction
  .metadata({ name: 'admin.product.price_change', limit: 'admin.mutate' })
  .inputSchema(changeProductPriceSchema)
  .action(async ({ parsedInput, ctx }) => {
    const result = await changeProductPrice(ctx.user, { id: parsedInput.id, priceCents: parsedInput.price });
    if (result.ok) refreshStore();
    return result;
  });

export const adjustProductStockAction = adminAction
  .metadata({ name: 'admin.product.stock_adjust', limit: 'admin.mutate' })
  .inputSchema(adjustProductStockSchema)
  .action(async ({ parsedInput, ctx }) => {
    const result = await adjustProductStock(ctx.user, parsedInput);
    if (result.ok) refreshStore();
    return result;
  });

export const deleteProductAction = adminAction
  .metadata({ name: 'admin.product.delete', limit: 'admin.mutate' })
  .inputSchema(deleteProductSchema)
  .action(async ({ parsedInput, ctx }) => {
    const result = await softDeleteProduct(ctx.user, parsedInput.id);
    if (!result.ok) return result;
    refreshStore();
    // La ficha abierta dejó de existir y la revalidación la vuelve a renderizar en esta misma respuesta:
    // sin redirigir desde acá, el admin cae en un 404 antes de que el cliente llegue a navegar.
    redirect('/admin/productos');
  });
