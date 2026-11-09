import { oid } from '../../lib/validation.js';
import { ensure, result } from '../../lib/errors.js';
import { destination } from '../../lib/dto.js';

export default async function obtenerOrdenDespacho(ctx) {
  const order = await ctx.db.collection('orders').findOne({ _id: oid(ctx.req.params.orderId) });
  ensure(order, 404, 'RESOURCE_NOT_FOUND', 'El pedido no está disponible.');
  ensure(order.status === 'payment_confirmed', 409, 'ORDER_STATE_CONFLICT', 'Solo se preparan pedidos pagados y no anulados.');
  ensure(!order.delivery.deliveredAt, 409, 'ORDER_ALREADY_DELIVERED', 'La entrega de este pedido ya fue completada.');
  // Prepara la comanda con los productos y los datos necesarios para entregar el pedido.
  return result({ orderId: order._id.toHexString(), number: order.number, receivedAt: order.receivedAt, customer: { name: order.contact.name, ...(order.delivery.method==='delivery'?{phone:order.contact.phone}:{}) }, delivery: { method: order.delivery.method, branchId: order.delivery.branchId, destinationSummary: destination(order) }, items: order.items.map(({ productId, name, quantity }) => ({ productId: productId.toHexString(), name, quantity })), paymentStatus: 'approved' });
}
