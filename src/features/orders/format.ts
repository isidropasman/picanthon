import type { OrderStatusView } from '@/features/orders/dto';

const dateTime = new Intl.DateTimeFormat('es-AR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'America/Argentina/Buenos_Aires',
});

export function formatOrderDate(iso: string): string {
  return dateTime.format(new Date(iso));
}

export function shortOrderId(id: string): string {
  return id.slice(0, 8).toUpperCase();
}

export const ORDER_STATUS_LABEL: Record<OrderStatusView, string> = {
  pending: 'Pago pendiente',
  paid: 'Pagado',
  cancelled: 'Cancelado',
  expired: 'Vencido',
};
