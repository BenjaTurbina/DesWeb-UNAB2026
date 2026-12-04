import { ObjectId } from 'mongodb';
import { ensure } from '../lib/errors.js';

export async function stockCommand(db, input, session) {
  const options = session ? { session } : {};
  const existing = await db.collection('stockReservations').findOne({ orderId: input.orderId }, options);
  // Descuenta las unidades disponibles y registra qué cantidades quedaron reservadas para el pedido.
  if (input.operation === 'reserve') {
    if (existing) return existing;
    const tracked = [];
    for (const line of input.items) {
      const _id = `${input.branchId}:${line.productId}`;
      const level = await db.collection('inventoryLevels').findOne({ _id }, options);
      ensure(level, 409, 'OUT_OF_STOCK', 'La sucursal todavía no tiene stock configurado para este producto.');
      const reserved = await db.collection('inventoryLevels').findOneAndUpdate({ _id, quantity: { $gte: line.quantity } }, { $inc: { quantity: -line.quantity, reserved: line.quantity } }, { ...options, returnDocument: 'after' });
      ensure(reserved, 409, 'OUT_OF_STOCK', 'La sucursal no dispone de las unidades solicitadas.');
      tracked.push({ levelId: _id, quantity: line.quantity });
    }
    const reservation = { _id: new ObjectId(), orderId: input.orderId, branchId: input.branchId, tracked, status: 'reserved', expiresAt: input.expiresAt, createdAt: new Date() };
    await db.collection('stockReservations').insertOne(reservation, options); return reservation;
  }
  if (!existing || existing.status === 'released' || (existing.status === 'consumed' && input.operation !== 'release')) return existing;
  const status = input.operation === 'release' ? 'released' : 'consumed';
  const changed = await db.collection('stockReservations').updateOne({ _id: existing._id, status: existing.status }, { $set: { status, updatedAt: new Date() } }, options);
  if (changed.modifiedCount) for (const line of existing.tracked) await db.collection('inventoryLevels').updateOne({ _id: line.levelId }, { $inc: { reserved: existing.status === 'reserved' ? -line.quantity : 0, ...(status === 'released' ? { quantity: line.quantity } : {}) } }, options);
  return { ...existing, status };
}
export function inventoryCommand(ctx, input, session) {
  return ctx.dependencies?.stock ? ctx.dependencies.stock({ ...input, ticket: session?.ticket }) : stockCommand(ctx.db, input, session);
}
