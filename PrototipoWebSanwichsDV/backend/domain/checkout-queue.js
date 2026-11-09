import { ensure } from '../lib/errors.js';

const queues = new Map();
let waiting = 0;
// Ordena las compras que usan los mismos productos antes de guardar la reserva.
// Las transacciones de MongoDB comprueban los cambios que llegan desde otros procesos.
export async function withCheckoutProducts(db, productIds, work) {
  ensure(waiting < 64, 429, 'CHECKOUT_BUSY', 'Hay muchos pedidos simultáneos. Reintenta en un momento.');
  waiting++;
  const held = [];
  try {
    const keys = [...new Set(productIds.map(id => `${db.databaseName}:${id}`))].sort();
    for (const key of keys) {
      const previous = queues.get(key) || Promise.resolve();
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const tail = previous.then(() => gate);
      queues.set(key, tail); held.push({ key, release, tail });
      await previous;
    }
    return await work();
  } finally {
    for (const { key, release, tail } of held.reverse()) { release(); if (queues.get(key) === tail) queues.delete(key); }
    waiting--;
  }
}
