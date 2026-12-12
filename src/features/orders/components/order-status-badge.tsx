import type { OrderStatusView } from '@/features/orders/dto';
import { ORDER_STATUS_LABEL } from '@/features/orders/format';

const TONE: Record<OrderStatusView, string> = {
  pending: 'border-warn/40 text-warn',
  paid: 'border-ok/40 text-ok',
  cancelled: 'border-line text-muted',
  expired: 'border-line text-muted',
};

export function OrderStatusBadge({ status }: { status: OrderStatusView }) {
  return (
    <span className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-xs uppercase tracking-wider ${TONE[status]}`}>
      {ORDER_STATUS_LABEL[status]}
    </span>
  );
}
