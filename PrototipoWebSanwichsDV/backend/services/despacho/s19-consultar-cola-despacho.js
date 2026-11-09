import { parse, filters, period, paginated,oid } from '../../lib/validation.js';
import { destination } from '../../lib/dto.js';
import { result } from '../../lib/errors.js';

export default async function consultarCola(ctx) {
  const q = parse(filters.dispatch, ctx.req.query, 'query');
  // Muestra los pedidos pagados del día que todavía no tienen la entrega cerrada.
  const filter = { status: 'payment_confirmed', 'delivery.deliveredAt': { $exists: false }, receivedAt: period(q.date) };
  if (q.deliveryMethod) filter['delivery.method'] = q.deliveryMethod;
  if(q.branchId) filter['delivery.branchId']=oid(q.branchId);
  const response = await paginated(ctx.db.collection('orders'), q, filter, order => ({ orderId: order._id.toHexString(), number: order.number, receivedAt: order.receivedAt, deliveryMethod: order.delivery.method, customer: { name: order.contact.name }, destinationSummary: destination(order), paymentStatus: 'approved' }), { receivedAt: 1, _id: 1 });
  return result(response.data, 200, response.meta);
}
