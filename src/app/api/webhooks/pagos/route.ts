import { after } from 'next/server';
import { sweepExpiredOrdersThrottled } from '@/features/checkout/create-order';
import { handlePaymentWebhook } from '@/features/checkout/webhook';

const MAX_BODY_BYTES = 262_144;

const BODY_BY_STATUS = {
  200: { received: true },
  400: { error: 'invalid' },
  500: { error: 'internal' },
  503: { error: 'unavailable' },
} as const;

// Mismo cuerpo para "sin firma", "firma inválida" y "cuerpo demasiado grande", y ninguna pista
// sobre si la orden existe.
export async function POST(request: Request): Promise<Response> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (!Number.isFinite(declared) || declared > MAX_BODY_BYTES) {
    return Response.json(BODY_BY_STATUS[400], { status: 400 });
  }

  // La firma cubre los bytes exactos: el cuerpo se lee crudo, sin parsear ni re-serializar.
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_BODY_BYTES) {
    return Response.json(BODY_BY_STATUS[400], { status: 400 });
  }

  const { status } = await handlePaymentWebhook({
    rawBody,
    headers: request.headers,
    url: new URL(request.url),
  });
  if (status === 200) after(() => sweepExpiredOrdersThrottled());
  return Response.json(BODY_BY_STATUS[status], { status, headers: { 'Cache-Control': 'no-store' } });
}
