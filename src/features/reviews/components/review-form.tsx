'use client';

import { useState, type FormEvent } from 'react';
import { useAction } from 'next-safe-action/hooks';
import { createReviewAction } from '@/features/reviews/actions';
import { REVIEW_BODY_MAX, REVIEW_BODY_MIN } from '@/features/reviews/schemas';
import { unwrapAction } from '@/lib/action-result';
import type { AppErrorCode } from '@/lib/errors';

// Textos fijos por código: nunca se imprime el mensaje de Zod ni el valor rechazado.
const MESSAGE_OVERRIDES: Partial<Record<AppErrorCode, string>> = {
  VALIDATION: `La reseña tiene que tener entre ${REVIEW_BODY_MIN} y ${REVIEW_BODY_MAX} caracteres, con al menos una letra o número y sin caracteres invisibles.`,
  CONFLICT: 'Ya opinaste sobre este producto.',
  NOT_FOUND: 'Este agente ya no está disponible.',
};

type Feedback = { kind: 'idle' } | { kind: 'published' } | { kind: 'error'; message: string };

export function ReviewForm({ productId }: { productId: string }) {
  const { executeAsync, isPending } = useAction(createReviewAction);
  const [body, setBody] = useState('');
  const [feedback, setFeedback] = useState<Feedback>({ kind: 'idle' });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = unwrapAction(await executeAsync({ productId, body }));
    if (result.ok) {
      setBody('');
      setFeedback({ kind: 'published' });
      return;
    }
    setFeedback({
      kind: 'error',
      message: MESSAGE_OVERRIDES[result.error.code] ?? result.error.message,
    });
  }

  if (feedback.kind === 'published') {
    return <p className="notice-ok">Publicamos tu reseña. Gracias por opinar.</p>;
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3" noValidate>
      <div>
        <label htmlFor="review-body" className="label">
          Tu reseña
        </label>
        <textarea
          id="review-body"
          name="body"
          className="field min-h-28"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          maxLength={REVIEW_BODY_MAX}
          required
          aria-describedby="review-body-hint"
        />
        <p id="review-body-hint" className="mt-1 text-xs text-muted">
          Texto plano, hasta {REVIEW_BODY_MAX} caracteres. Se publica con un seudónimo y no se puede editar.
        </p>
      </div>

      <div aria-live="polite">
        {feedback.kind === 'error' ? <p className="notice-error">{feedback.message}</p> : null}
      </div>

      <button type="submit" className="btn" disabled={isPending}>
        {isPending ? 'Publicando…' : 'Publicar reseña'}
      </button>
    </form>
  );
}
