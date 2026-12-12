import 'server-only';
import { randomUUID } from 'node:crypto';
import { head, put } from '@vercel/blob';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { env } from '@/env';
import { MAX_UPLOAD_BYTES } from '@/features/admin/schemas';
import { appError, type AppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { err, ok, type Result } from '@/lib/result';

export type UploadRejection = 'size' | 'type' | 'dimensions' | 'decode';

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_INPUT_PIXELS = 24_000_000;
const MIN_SIDE = 200;
const MAX_SIDE = 1200;

// Lo que se guarda son píxeles nuevos en un contenedor nuevo: nombre, tipo declarado, metadatos
// y cualquier byte pegado al archivo original no sobreviven.
export async function processImage(
  input: Buffer,
): Promise<Result<{ bytes: Buffer }, { reason: UploadRejection }>> {
  if (input.length === 0 || input.length > MAX_UPLOAD_BYTES) return err({ reason: 'size' });

  const detected = await fileTypeFromBuffer(input);
  if (!detected || !ALLOWED_MIME.has(detected.mime)) return err({ reason: 'type' });

  try {
    const image = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', animated: false });
    const meta = await image.metadata();
    if (!meta.width || !meta.height || meta.width < MIN_SIDE || meta.height < MIN_SIDE) {
      return err({ reason: 'dimensions' });
    }
    const bytes = await image
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .timeout({ seconds: 10 })
      .toBuffer();
    return ok({ bytes });
  } catch {
    return err({ reason: 'decode' });
  }
}

export type ImageStore = {
  put(pathname: string, bytes: Buffer): Promise<void>;
  exists(pathname: string): Promise<boolean>;
};

export const blobImageStore: ImageStore = {
  async put(pathname, bytes) {
    await put(pathname, bytes, {
      access: 'public',
      contentType: 'image/webp',
      addRandomSuffix: false,
      allowOverwrite: false,
      token: env.BLOB_READ_WRITE_TOKEN,
    });
  },
  async exists(pathname) {
    try {
      await head(pathname, { token: env.BLOB_READ_WRITE_TOKEN });
      return true;
    } catch {
      return false;
    }
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const imagePathname = (imageId: string) => `products/${imageId}.webp`;
const imageUrl = (imageId: string) => `https://${env.BLOB_PUBLIC_HOSTNAME}/${imagePathname(imageId)}`;

export async function storeProductImage(
  bytes: Buffer,
  store: ImageStore = blobImageStore,
): Promise<Result<{ imageId: string; url: string }, AppError>> {
  const imageId = randomUUID();
  try {
    await store.put(imagePathname(imageId), bytes);
  } catch (cause) {
    logger.error('upload.store_failed', { cause });
    return err(appError('INTERNAL'));
  }
  return ok({ imageId, url: imageUrl(imageId) });
}

// El cliente solo manda un UUID: la URL se arma acá y se confirma que el objeto existe en el store.
export async function resolveProductImage(
  imageId: string,
  store: ImageStore = blobImageStore,
): Promise<Result<{ url: string }, AppError>> {
  if (!UUID.test(imageId)) return err(appError('VALIDATION'));
  if (!(await store.exists(imagePathname(imageId)))) return err(appError('VALIDATION'));
  return ok({ url: imageUrl(imageId) });
}
