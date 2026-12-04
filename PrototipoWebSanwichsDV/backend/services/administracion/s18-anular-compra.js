import { z } from 'zod';
import { parse, text } from '../../lib/validation.js';
import { ensure, result } from '../../lib/errors.js';
import { transaction } from '../../db.js';
import { ownOrder } from '../../domain/orders.js';
import { inventoryCommand } from '../../systems/stock.js';
import { enqueueEvent } from '../../systems/events.js';
import { auditChange } from '../../access/audit.js';
import { requireRoles } from '../../lib/security.js';

export default async function anularCompra(ctx) {
  requireRoles(ctx, ['administrator', 'client']);
  const isClient = ctx.user.role === 'client';
  const data = parse(z.strictObject({ reason: text(5, 300) }), ctx.req.body);
  return transaction(ctx, async session => {
    const order = await ownOrder(ctx, ctx.req.params.orderId, session);
    if (order.status === 'cancelled') ensure(order.cancellation.reason === data.reason, 409, 'CANCELLATION_CONFLICT', 'La compra ya tiene otro motivo de anulación.');
    else {
      ensure(!order.delivery?.deliveredAt, 409, 'ORDER_ALREADY_DELIVERED', 'La entrega ya fue completada; no se puede anular desde esta operación.');
      ensure(['pending_payment', 'payment_confirmed'].includes(order.status), 409, 'ORDER_STATE_CONFLICT', 'La compra no admite anulación.');
      // Guarda el motivo de anulación y libera la reserva de productos del pedido.
      order.cancellation = { reason: data.reason, cancelledAt: new Date(), cancelledByUserId: ctx.user._id, ...(isClient && order.status === 'payment_confirmed' ? { refundRequested: true, refundProcessed: false } : {}) };
      await ctx.db.collection('orders').updateOne({ _id: order._id }, { $set: { status: 'cancelled', cancellation: order.cancellation }, $inc: { revision: 1 } }, { session });
      await inventoryCommand(ctx, { operation: 'release', orderId: order._id }, session);
      await enqueueEvent(ctx, 'orders.cancelled', order._id, { orderId: order._id }, session);
      await auditChange(ctx, 'S18', order._id, ['status', 'cancellation'], session);
    }
    return result({ orderId: order._id.toHexString(), status: 'cancelled', cancellation: { reason: order.cancellation.reason, cancelledAt: order.cancellation.cancelledAt, refundRequested: Boolean(order.cancellation.refundRequested) }, refundProcessed: false });
  });
}
