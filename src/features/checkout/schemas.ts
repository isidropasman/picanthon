import { z } from 'zod';

// Sin campos: ítems, precios, cupón, total y dirección se leen de la base. Cualquier clave extra
// (total, price, orderId, userId) hace fallar la validación.
export const startCheckoutSchema = z.strictObject({});
