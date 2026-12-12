import type { ShippingAddress } from '@/db/schema';

export function AddressBlock({ address }: { address: ShippingAddress }) {
  return (
    <address className="text-sm not-italic leading-6 text-muted [overflow-wrap:anywhere]">
      <p className="font-medium text-paper">{address.fullName}</p>
      <p>{address.street}</p>
      <p>
        {address.city}, {address.province}
      </p>
      <p>CP {address.postalCode}</p>
    </address>
  );
}
