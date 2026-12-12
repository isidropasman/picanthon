import type { Metadata } from 'next';
import { CartView } from '@/features/cart/components/cart-view';
import { computeCartTotals } from '@/features/cart/dal';
import { toCartDto } from '@/features/cart/dto';
import { requireUser } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Carrito' };

export default async function CartPage() {
  const user = await requireUser();
  const cart = toCartDto(await computeCartTotals(user.userId));

  return (
    <div className="page">
      <p className="eyebrow">Tu compra</p>
      <h1 className="page-title mt-2">Carrito</h1>
      <CartView initial={cart} />
    </div>
  );
}
