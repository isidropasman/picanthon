import { esES } from '@clerk/localizations';

const SIGN_IN_FAILED = 'Correo o contraseña incorrectos.';

// Un mensaje distinto para "no existe la cuenta" y "contraseña incorrecta" le confirma a un tercero qué correos están registrados.
export const clerkLocalization: typeof esES = {
  ...esES,
  unstable__errors: {
    ...esES.unstable__errors,
    form_identifier_not_found: SIGN_IN_FAILED,
    form_password_incorrect: SIGN_IN_FAILED,
    form_password_or_identifier_incorrect: SIGN_IN_FAILED,
  },
};
