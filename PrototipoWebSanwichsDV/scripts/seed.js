import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { connectDatabase, createIndexes } from '../backend/db.js';
import { prepareCatalogOrder } from '../backend/domain/catalog.js';

export const stableId = key => new ObjectId(createHash('sha256').update(`sandwichdv:${key}`).digest('hex').slice(0, 24));
export async function seed(db) {
  const writes = [];
  await createIndexes(db);
  // Estos datos solo inicializan MongoDB; el navegador siempre consulta la API.
  const initialProducts = JSON.parse(await fs.readFile(new URL('./data/catalogo-inicial.json', import.meta.url), 'utf8'));
  for (const [index, initial] of initialProducts.entries()) {
    const { image, ...data } = initial;
    const product = { ...data, _id: stableId(data.sourceKey), displayOrder: index + 1, image: { id: stableId(image.key), url: image.url }, createdAt: new Date(), updatedAt: new Date() };
    writes.push(db.collection('products').updateOne({ sourceKey: data.sourceKey }, { $setOnInsert: product }, { upsert: true }));
  }
  await Promise.all(writes);
  await prepareCatalogOrder(db);
  // Agrega las sucursales iniciales si todavía no están guardadas.
  const branches = [
    { slug: 'recoleta', name: 'Recoleta · Casa Matriz', street: 'Av. Recoleta 450', commune: 'Recoleta', latitude: -33.42761, longitude: -70.6467278 },
    { slug: 'providencia', name: 'Providencia', street: 'Av. Providencia 1240', commune: 'Providencia', latitude: -33.4288998, longitude: -70.6208661 },
    { slug: 'centro', name: 'Santiago Centro', street: 'Paseo Huérfanos 890', commune: 'Santiago', latitude: -33.4394324, longitude: -70.649562 }
  ];
  for (const branch of branches) {
    const { street, commune, ...data } = branch;
    await db.collection('branches').updateOne({ _id: stableId(`branch:${branch.slug}`) }, { $setOnInsert: { ...data, address: { street, commune, province: 'Santiago', region: 'Metropolitana de Santiago' }, active: true, pickupEnabled: true, deliveryEnabled: true, deliveryRadiusKm: 3 } }, { upsert: true });
  }
  // Inicializa solo los pares producto-sucursal que todavía no tienen existencias configuradas.
  const [products, activeBranches] = await Promise.all([
    db.collection('products').find({}).project({ _id: 1, category: 1 }).toArray(),
    db.collection('branches').find({ active: true }).project({ _id: 1 }).toArray()
  ]);
  const now = new Date();
  const stockDefaults = activeBranches.flatMap(branch => products.map(product => {
    const _id = `${branch._id}:${product._id}`;
    return {
      updateOne: {
        filter: { _id },
        update: { $setOnInsert: { productId: product._id, branchId: branch._id, quantity: product.category === 'drinks' ? 10 : 4, reserved: 0, createdAt: now, updatedAt: now } },
        upsert: true
      }
    };
  }));
  if (stockDefaults.length) await db.collection('inventoryLevels').bulkWrite(stockDefaults, { ordered: false });
  // Prepara la promoción inicial usando el producto guardado en el catálogo.
  const product = await db.collection('products').findOne({ _id: stableId('html:3') });
  await db.collection('promotions').updateOne({ _id: stableId('promo:2x1') }, { $setOnInsert: { name: 'Martes 2x1 Churrasco Italiano', productId: product._id, active: true, weekday: 2, startsAt: new Date('2026-01-01T00:00:00Z'), endsAt: new Date('2030-01-01T00:00:00Z'), requiredUnits: 2, chargedUnits: 1 } }, { upsert: true });
  return { products: initialProducts.length, branches: branches.length };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { db, client } = await connectDatabase();
  try { console.log(JSON.stringify(await seed(db))); } finally { await client.close(); }
}
