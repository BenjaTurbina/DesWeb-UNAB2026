import { z } from 'zod';
import { parse, oid } from '../lib/validation.js';
import { ensure, result } from '../lib/errors.js';
import { transaction } from '../db.js';
import { auditChange } from '../access/audit.js';
import { enqueueEvent } from '../systems/events.js';

export async function completeDelivery(ctx) {
  parse(z.strictObject({}), ctx.req.body);
  const _id = oid(ctx.req.params.orderId);
  return transaction(ctx, async session => {
    const order = await ctx.db.collection('orders').findOne({ _id }, { session });
    ensure(order, 404, 'RESOURCE_NOT_FOUND', 'El pedido no está disponible.');
    ensure(order.status === 'payment_confirmed', 409, 'ORDER_STATE_CONFLICT', 'Solo se puede cerrar la entrega de un pedido pagado y no anulado.');
    // Registra la entrega una sola vez y avisa a despacho para retirar el pedido de preparación.
    if (!order.delivery.deliveredAt) {
      const deliveredAt = new Date();
      await ctx.db.collection('orders').updateOne({ _id, status: 'payment_confirmed', 'delivery.deliveredAt': { $exists: false } }, { $set: { 'delivery.deliveredAt': deliveredAt, 'delivery.deliveredByUserId': ctx.user._id }, $inc: { revision: 1 } }, { session });
      await auditChange(ctx, 'C10', _id, ['delivery.deliveredAt'], session);
      await enqueueEvent(ctx, 'orders.delivered', _id, { orderId: _id }, session);
      order.delivery.deliveredAt = deliveredAt;
    }
    return result({ orderId: _id.toHexString(), deliveredAt: order.delivery.deliveredAt });
  });
}
