import { parse, filters, period, paginated } from '../lib/validation.js';
import { destination } from '../lib/dto.js';
import { result } from '../lib/errors.js';

export default async function consultarCola(ctx) {
  const q = parse(filters.dispatch, ctx.req.query, 'query');
  const filter = { status: 'payment_confirmed', receivedAt: period(q.date) };
  if (q.deliveryMethod) filter['delivery.method'] = q.deliveryMethod;
  const response = await paginated(ctx.db.collection('orders'), q, filter, order => ({ orderId: order._id.toHexString(), number: order.number, receivedAt: order.receivedAt, deliveryMethod: order.delivery.method, customer: { name: order.contact.name }, destinationSummary: destination(order), paymentStatus: 'approved' }), { receivedAt: 1, _id: 1 });
  return result(response.data, 200, response.meta);
}
