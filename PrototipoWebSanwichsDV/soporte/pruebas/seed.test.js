// Comprueba que los datos iniciales se carguen sin duplicar los registros existentes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { connectDatabase } from '../../backend/db.js';
import { seed, stableId } from '../../scripts/seed.js';

test('Semilla independiente del HTML: repetirla conserva productos editados y referencias', async () => {
  const database = `sandwichdv_seed_test_${randomUUID().replaceAll('-', '')}`;
  const { db, client } = await connectDatabase(database);
  try {
    assert.equal((await seed(db)).products, 17);
    const productId = stableId('html:3');
    const updatedAt = new Date('2026-11-04T12:00:00Z');
    await db.collection('products').updateOne({ _id: productId }, { $set: { name: 'Nombre modificado en MongoDB', price: 7890, updatedAt } });
    const before = await db.collection('products').findOne({ _id: productId });
    await seed(db);
    assert.deepEqual(await db.collection('products').findOne({ _id: productId }), before);
    assert.equal(await db.collection('products').countDocuments(), 17);
    assert.equal(await db.collection('branches').countDocuments(), 3);
    assert.equal(await db.collection('promotions').countDocuments(), 1);
    const promotion = await db.collection('promotions').findOne({ _id: stableId('promo:2x1') });
    assert.equal(promotion.productId.toHexString(), productId.toHexString());
  } finally {
    if (/^sandwichdv_seed_test_[a-f0-9]{32}$/.test(db.databaseName)) await db.dropDatabase();
    await client.close();
  }
});
