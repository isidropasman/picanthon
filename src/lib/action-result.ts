import { appError, type AppError } from '@/lib/errors';
import { err, type Result } from '@/lib/result';

type ActionOutcome<T> =
  | { data?: Result<T, AppError>; serverError?: AppError; validationErrors?: unknown }
  | undefined;

// Colapsa las tres salidas de next-safe-action en un único Result para la UI.
export function unwrapAction<T>(outcome: ActionOutcome<T>): Result<T, AppError> {
  if (outcome?.data) return outcome.data;
  if (outcome?.serverError) return err(outcome.serverError);
  if (outcome?.validationErrors) return err(appError('VALIDATION'));
  return err(appError('INTERNAL'));
}
