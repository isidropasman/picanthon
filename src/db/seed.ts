import { config } from 'dotenv';

config({ path: ['.env.development.local', '.env.local'], quiet: true });

async function main(): Promise<void> {
  // Import dinámico: @/db/client valida el env al cargarse y dotenv tiene que haber corrido antes.
  const [{ db }, { seedProducts }, { seedCoupons }] = await Promise.all([
    import('@/db/client'),
    import('@/db/seeds/products'),
    import('@/db/seeds/coupons'),
  ]);
  const products = await seedProducts(db);
  const coupons = await seedCoupons(db);
  process.stdout.write(`Seed listo: ${products} productos y ${coupons} cupones nuevos.\n`);
  await db.$client.end();
}

main().catch((cause: unknown) => {
  process.stderr.write(`Seed falló: ${cause instanceof Error ? cause.message : 'error desconocido'}\n`);
  process.exit(1);
});
