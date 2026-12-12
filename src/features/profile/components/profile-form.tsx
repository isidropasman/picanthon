'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useAction } from 'next-safe-action/hooks';
import { updateProfile } from '@/features/profile/actions';
import type { ProfileDto } from '@/features/profile/dto';
import { PROVINCES } from '@/features/profile/schemas';
import { unwrapAction } from '@/lib/action-result';

const FIELDS = ['fullName', 'street', 'city', 'province', 'postalCode'] as const;
type Field = (typeof FIELDS)[number];

// Texto fijo por campo: nunca se imprime el mensaje de Zod, que refleja las claves
// desconocidas que haya mandado el cliente.
const FIELD_MESSAGES: Record<Field, string> = {
  fullName: 'Entre 2 y 120 caracteres, sin emojis ni caracteres invisibles.',
  street: 'Entre 3 y 160 caracteres, sin emojis ni caracteres invisibles.',
  city: 'Entre 2 y 80 caracteres, sin emojis ni caracteres invisibles.',
  province: 'Elegí una provincia de la lista.',
  postalCode: 'Entre 4 y 8 letras o números, sin espacios ni símbolos.',
};

type Feedback =
  | { kind: 'idle' }
  | { kind: 'saved' }
  | { kind: 'error'; message: string; fields: Field[] };

function invalidFields(validationErrors: unknown): Field[] {
  if (typeof validationErrors !== 'object' || validationErrors === null) return [];
  return FIELDS.filter((field) => field in validationErrors);
}

function textValue(data: FormData, field: Field): string {
  const value = data.get(field);
  return typeof value === 'string' ? value : '';
}

export function ProfileForm({ initial, fromCheckout }: { initial: ProfileDto | null; fromCheckout: boolean }) {
  const { executeAsync, isPending } = useAction(updateProfile);
  const [feedback, setFeedback] = useState<Feedback>({ kind: 'idle' });
  const invalid = feedback.kind === 'error' ? feedback.fields : [];

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const outcome = await executeAsync({
      fullName: textValue(data, 'fullName'),
      street: textValue(data, 'street'),
      city: textValue(data, 'city'),
      // El cast solo satisface el tipo del cliente: el enum se valida en el servidor.
      province: textValue(data, 'province') as (typeof PROVINCES)[number],
      postalCode: textValue(data, 'postalCode'),
    });
    const result = unwrapAction(outcome);
    if (result.ok) {
      setFeedback({ kind: 'saved' });
      return;
    }
    setFeedback({
      kind: 'error',
      message: result.error.message,
      fields: invalidFields(outcome?.validationErrors),
    });
  }

  const fieldError = (field: Field) =>
    invalid.includes(field) ? (
      <p id={`${field}-error`} className="mt-1 text-xs text-chili">
        {FIELD_MESSAGES[field]}
      </p>
    ) : null;

  const describedBy = (field: Field) => (invalid.includes(field) ? `${field}-error` : undefined);

  return (
    <form onSubmit={handleSubmit} className="card space-y-5 p-6" noValidate>
      <div>
        <label htmlFor="fullName" className="label">
          Nombre y apellido
        </label>
        <input
          id="fullName"
          name="fullName"
          className="field"
          defaultValue={initial?.fullName ?? ''}
          maxLength={120}
          autoComplete="name"
          required
          aria-invalid={invalid.includes('fullName')}
          aria-describedby={describedBy('fullName')}
        />
        {fieldError('fullName')}
      </div>

      <div>
        <label htmlFor="street" className="label">
          Calle, número, piso y depto
        </label>
        <input
          id="street"
          name="street"
          className="field"
          defaultValue={initial?.street ?? ''}
          maxLength={160}
          autoComplete="street-address"
          required
          aria-invalid={invalid.includes('street')}
          aria-describedby={describedBy('street')}
        />
        {fieldError('street')}
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label htmlFor="city" className="label">
            Ciudad
          </label>
          <input
            id="city"
            name="city"
            className="field"
            defaultValue={initial?.city ?? ''}
            maxLength={80}
            autoComplete="address-level2"
            required
            aria-invalid={invalid.includes('city')}
            aria-describedby={describedBy('city')}
          />
          {fieldError('city')}
        </div>

        <div>
          <label htmlFor="province" className="label">
            Provincia
          </label>
          <select
            id="province"
            name="province"
            className="field"
            defaultValue={initial?.province ?? ''}
            autoComplete="address-level1"
            required
            aria-invalid={invalid.includes('province')}
            aria-describedby={describedBy('province')}
          >
            <option value="" disabled>
              Elegí una provincia
            </option>
            {PROVINCES.map((province) => (
              <option key={province} value={province}>
                {province}
              </option>
            ))}
          </select>
          {fieldError('province')}
        </div>
      </div>

      <div className="sm:max-w-48">
        <label htmlFor="postalCode" className="label">
          Código postal
        </label>
        <input
          id="postalCode"
          name="postalCode"
          className="field"
          defaultValue={initial?.postalCode ?? ''}
          maxLength={12}
          autoComplete="postal-code"
          required
          aria-invalid={invalid.includes('postalCode')}
          aria-describedby={describedBy('postalCode')}
        />
        {fieldError('postalCode')}
      </div>

      <div aria-live="polite" className="space-y-3">
        {feedback.kind === 'error' ? <p className="notice-error">{feedback.message}</p> : null}
        {feedback.kind === 'saved' ? (
          <p className="notice-ok">
            Guardamos tu dirección.{' '}
            {fromCheckout ? (
              <Link href="/checkout" className="underline">
                Volver al checkout
              </Link>
            ) : null}
          </p>
        ) : null}
      </div>

      <button type="submit" className="btn" disabled={isPending}>
        {isPending ? 'Guardando…' : 'Guardar dirección'}
      </button>
    </form>
  );
}
