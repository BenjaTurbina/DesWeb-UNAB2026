import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { parse, id } from '../lib/validation.js';
import { ensure, result } from '../lib/errors.js';
import { idempotent } from '../lib/idempotency.js';
import { paymentDTO } from '../lib/dto.js';
import { ownOrder } from '../domain/orders.js';

export default async function iniciarPago(ctx) {
  const data = parse(z.strictObject({ orderId: id, paymentMethod: z.enum(['card', 'webpay']) }), ctx.req.body);
  ensure(ctx.adapters.paymentConfigured(), 503, 'INTEGRATION_NOT_CONFIGURED', 'La pasarela de pagos aún no está configurada.');
  let created;
  const response = await idempotent(ctx, 'S08', data, async session => {
    created = null;
    const order = await ownOrder(ctx, data.orderId, session);
    ensure(order.clientId.equals(ctx.user._id), 404, 'RESOURCE_NOT_FOUND', 'El pedido no está disponible.');
    ensure(order.status === 'pending_payment', 409, 'ORDER_STATE_CONFLICT', 'El pedido no admite un nuevo pago.');
    ensure(!order.paymentExpiresAt || order.paymentExpiresAt > new Date(), 409, 'ORDER_STATE_CONFLICT', 'El plazo de pago del pedido venció.');
    const existing = await ctx.db.collection('payments').findOne({ orderId: order._id, active: true }, { session });
    if (existing) return result({ payment: paymentDTO(existing), action: existing.action || null }, existing.verificationPending ? 202 : 200);
    // Escribir el pedido coordina cancelación, confirmación y nuevos intentos concurrentes.
    await ctx.db.collection('orders').updateOne({ _id: order._id }, { $inc: { revision: 1 } }, { session });
    created = { _id: new ObjectId(), orderId: order._id, clientId: ctx.user._id, paymentMethod: data.paymentMethod, provider: 'configured_adapter', status: 'pending', active: true, verificationPending: true, amount: order.amounts.total, currency: order.amounts.currency, createdAt: new Date() };
    await ctx.db.collection('payments').insertOne(created, { session });
    return result({ payment: paymentDTO(created), action: null }, 202);
  });
  if (response.replayed || !created) return response;
  try {
    // Nunca dentro de withTransaction: sus reintentos no deben repetir cobros.
    const started = await ctx.adapters.startPayment(created);
    const action = { type: 'redirect', url: started.redirectUrl };
    const secrets = started.encryptedProviderToken ? { encryptedProviderToken: started.encryptedProviderToken, providerTokenHash: started.providerTokenHash, gatewayUrl: started.gatewayUrl } : {};
    await ctx.db.collection('payments').updateOne({ _id: created._id }, { $set: { provider: started.provider, providerReference: started.reference, verificationPending: false, action, ...secrets } });
    const completed = result({ payment: paymentDTO({ ...created, provider: started.provider }), action }, 201);
    await ctx.db.collection('idempotency').updateOne({ actor: ctx.user._id.toHexString(), service: 'S08', key: ctx.req.get('Idempotency-Key') }, { $set: { response: completed } });
    return completed;
  } catch (error) {
    // El intento queda pendiente; un timeout no permite abrir un segundo cobro.
    throw error;
  }
}
