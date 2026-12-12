import type { ShippingAddress } from '@/db/schema';

export function AddressBlock({ address }: { address: ShippingAddress }) {
  return (
    <address className="not-italic text-sm leading-6 text-zinc-300 break-words">
      <p className="font-medium text-zinc-100">{address.fullName}</p>
      <p>{address.street}</p>
      <p>
        {address.city}, {address.province}
      </p>
      <p>CP {address.postalCode}</p>
    </address>
  );
}
