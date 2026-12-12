import 'server-only';

import { eq, sql } from 'drizzle-orm';

import { db, type Tx } from '@/db/client';
import { profiles, type ShippingAddress } from '@/db/schema';
import { appError, type AppError } from '@/lib/errors';
import { err, ok, type Result } from '@/lib/result';

import type { ProfileDto } from './dto';
import type { ProfileInput } from './schemas';

const addressColumns = {
  fullName: profiles.fullName,
  street: profiles.street,
  city: profiles.city,
  province: profiles.province,
  postalCode: profiles.postalCode,
};

export async function getProfile(userId: string): Promise<ProfileDto | null> {
  const [row] = await db
    .select(addressColumns)
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);
  return row ?? null;
}

export async function upsertProfile(userId: string, input: ProfileInput): Promise<ProfileDto> {
  // Las columnas se nombran una por una: un spread del input reabriría el mass assignment
  // el día que el schema Zod se afloje.
  const [row] = await db
    .insert(profiles)
    .values({
      userId,
      fullName: input.fullName,
      street: input.street,
      city: input.city,
      province: input.province,
      postalCode: input.postalCode,
    })
    .onConflictDoUpdate({
      target: profiles.userId,
      set: {
        fullName: input.fullName,
        street: input.street,
        city: input.city,
        province: input.province,
        postalCode: input.postalCode,
        updatedAt: sql`now()`,
      },
    })
    .returning(addressColumns);
  if (!row) throw new Error('upsertProfile: el upsert no devolvió fila');
  return row;
}

export async function getShippingAddressForOrder(
  userId: string,
  tx: Tx,
): Promise<Result<ShippingAddress, AppError>> {
  const [row] = await tx
    .select(addressColumns)
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);
  if (!row) return err(appError('PROFILE_REQUIRED'));
  return ok({
    fullName: row.fullName,
    street: row.street,
    city: row.city,
    province: row.province,
    postalCode: row.postalCode,
  });
}
