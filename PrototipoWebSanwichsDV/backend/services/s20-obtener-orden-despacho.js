import { oid } from '../lib/validation.js';
import { ensure, result } from '../lib/errors.js';
import { destination } from '../lib/dto.js';

export default async function obtenerOrdenDespacho(ctx) {
  const order = await ctx.db.collection('orders').findOne({ _id: oid(ctx.req.params.orderId) });
  ensure(order, 404, 'RESOURCE_NOT_FOUND', 'El pedido no está disponible.');
  ensure(order.status === 'payment_confirmed', 409, 'ORDER_STATE_CONFLICT', 'Solo se preparan pedidos pagados y no anulados.');
  return result({ orderId: order._id.toHexString(), number: order.number, receivedAt: order.receivedAt, customer: { name: order.contact.name, phone: order.contact.phone }, delivery: { method: order.delivery.method, branchId: order.delivery.branchId, destinationSummary: destination(order), ...(order.delivery.address ? { address: order.delivery.address, notes: order.delivery.address.notes } : {}) }, items: order.items.map(({ productId, name, quantity }) => ({ productId: productId.toHexString(), name, quantity })), paymentStatus: 'approved' });
}
