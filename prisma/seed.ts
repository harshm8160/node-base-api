import { db } from '../src/db';

async function main() {
  await db.quote.deleteMany();
  await db.product.deleteMany();
  await db.product.createMany({
    data: [
      { name: 'Harbour paver', material: 'limestone', color: 'grey', pricePerSqmCents: 5000 },
      { name: 'Dune tile', material: 'travertine', color: 'beige', pricePerSqmCents: 6200 },
      { name: 'Night slab', material: 'basalt', color: 'black', pricePerSqmCents: 7400 },
      { name: 'Clay brick', material: 'terracotta', color: 'red', pricePerSqmCents: 3900 },
    ],
  });
  console.log('Added 4 sample products');
}

main().finally(() => db.$disconnect());
