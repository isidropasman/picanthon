'use server';

import { revalidatePath } from 'next/cache';

import { ok } from '@/lib/result';
import { authedAction } from '@/lib/safe-action';

import { upsertProfile } from './dal';
import { profileSchema } from './schemas';

export const updateProfile = authedAction
  .metadata({ name: 'profile.update', limit: 'profile.update' })
  .inputSchema(profileSchema)
  .action(async ({ parsedInput, ctx }) => {
    const profile = await upsertProfile(ctx.user.userId, parsedInput);
    revalidatePath('/perfil');
    return ok(profile);
  });
