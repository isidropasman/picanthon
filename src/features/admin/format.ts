import type { OrderStatus } from '@/features/admin/schemas';

const dateTime = new Intl.DateTimeFormat('es-AR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Argentina/Buenos_Aires',
});

export const formatDateTime = (date: Date) => dateTime.format(date);

export const centsToDecimalString = (cents: number) =>
  `${Math.trunc(cents / 100)},${String(cents % 100).padStart(2, '0')}`;

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'Pendiente',
  paid: 'Pagado',
  cancelled: 'Cancelado',
  expired: 'Vencido',
};

export const ORDER_STATUS_TONES: Record<OrderStatus, string> = {
  pending: 'text-warn',
  paid: 'text-ok',
  cancelled: 'text-muted',
  expired: 'text-muted',
};
