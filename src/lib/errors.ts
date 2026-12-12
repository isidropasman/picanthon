export type AppErrorCode =
  | 'UNAUTHENTICATED'
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'RATE_LIMITED'
  | 'BOT_DETECTED'
  | 'CONFLICT'
  | 'OUT_OF_STOCK'
  | 'CART_CHANGED'
  | 'COUPON_INVALID'
  | 'PROFILE_REQUIRED'
  | 'UPLOAD_REJECTED'
  | 'ORDER_TOO_LARGE'
  | 'PAYMENT_UNAVAILABLE'
  | 'INTERNAL';

export type AppError = { code: AppErrorCode; message: string };

export const PUBLIC_MESSAGES: Record<AppErrorCode, string> = {
  UNAUTHENTICATED: 'Tenés que iniciar sesión para continuar.',
  NOT_FOUND: 'No encontramos lo que buscabas.',
  VALIDATION: 'Los datos enviados no son válidos.',
  RATE_LIMITED: 'Demasiados intentos. Esperá un momento y volvé a probar.',
  BOT_DETECTED: 'No pudimos verificar tu solicitud. Volvé a intentarlo.',
  CONFLICT: 'La operación no se pudo completar porque los datos cambiaron. Volvé a intentarlo.',
  OUT_OF_STOCK: 'No hay stock suficiente de alguno de los agentes.',
  CART_CHANGED: 'Tu carrito cambió. Revisalo antes de continuar.',
  COUPON_INVALID: 'El cupón no es válido.',
  PROFILE_REQUIRED: 'Completá tu perfil con la dirección de envío antes de comprar.',
  UPLOAD_REJECTED: 'El archivo no se pudo aceptar. Subí un JPG, PNG o WebP de hasta 4 MB.',
  ORDER_TOO_LARGE: 'El pedido supera el monto máximo por compra. Quitá algún agente y volvé a intentar.',
  PAYMENT_UNAVAILABLE: 'No pudimos iniciar el pago. Volvé a intentarlo en unos minutos.',
  INTERNAL: 'Ocurrió un error. Volvé a intentarlo en unos minutos.',
};

export function appError(code: AppErrorCode): AppError {
  return { code, message: PUBLIC_MESSAGES[code] };
}
