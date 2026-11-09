import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { parse, id } from '../../lib/validation.js';
import { ensure, result } from '../../lib/errors.js';
import { idempotent } from '../../lib/idempotency.js';
import { paymentDTO } from '../../lib/dto.js';
import { ownOrder } from '../../domain/orders.js';
import { inspectAttempt } from '../../domain/payment-attempts.js';
import confirmarPago from '../interno/s13-confirmar-pago.js';
import { decrypt } from '../../lib/encryption.js';
import { oid } from '../../lib/validation.js';
import { ensurePaymentStarted, paymentStartPolicy } from '../../domain/payment-start.js';

export default async function iniciarPago(ctx) {
  const data = parse(z.strictObject({ orderId: id, paymentMethod: z.enum(['card', 'webpay']) }), ctx.req.body);
  parse(z.uuidv4(),ctx.req.get('Idempotency-Key'),'header');
  ensure(ctx.adapters.paymentConfigured(), 503, 'INTEGRATION_NOT_CONFIGURED', 'La pasarela de pagos aún no está configurada.');
  const owned=await ownOrder(ctx,data.orderId);
  ensure(owned.clientId.equals(ctx.user._id),404,'RESOURCE_NOT_FOUND','El pedido no está disponible.');
  const current=await ctx.db.collection('payments').findOne({orderId:owned._id,active:true,provider:'webpay_integration'});
  // Comprueba el intento anterior antes de permitir que se prepare otro pago.
  if(current?.encryptedProviderToken && owned.status==='pending_payment') {
    const {checked}=await inspectAttempt(ctx,current._id);
    if(checked.status!=='pending') await confirmarPago({...ctx,readOnlyPayment:true,req:{params:{paymentId:current._id.toHexString()},body:{providerEventId:`retry:${current._id}`,providerToken:decrypt(current.encryptedProviderToken)}}});
    else if(checked.providerStatus!=='INITIALIZED') return result({payment:paymentDTO(current),action:null},202);
  }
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
    created = { _id: new ObjectId(), orderId: order._id, clientId: ctx.user._id, paymentMethod: data.paymentMethod, provider: 'configured_adapter', status: 'pending', active: true, verificationPending: true, amount: order.amounts.total, currency: order.amounts.currency, createdAt: new Date(), startState: 'queued', startAttempts: 0, ...paymentStartPolicy(ctx.adapters) };
    await ctx.db.collection('payments').insertOne(created, { session });
    return result({ payment: paymentDTO(created), action: null }, 202);
  });
  const latest=await ctx.db.collection('payments').findOne({_id:oid(response.data.payment.id),clientId:ctx.user._id});
  ensure(latest && latest.status!=='declined' && latest.active!==false,409,'PAYMENT_ATTEMPT_CLOSED','El intento anterior terminó. Inicia un nuevo intento de pago para este pedido.');
  // Recupera la preparación fuera de la transacción, usando siempre el mismo intento.
  const prepared=await ensurePaymentStarted(ctx,latest._id),payment=prepared.payment;
  const currentOrder=await ownOrder(ctx,data.orderId);
  const orderAllowsPayment=currentOrder.status==='pending_payment' && (!currentOrder.paymentExpiresAt || currentOrder.paymentExpiresAt>new Date());
  const ready=payment.status==='pending' && !payment.verificationPending && orderAllowsPayment && prepared.continuationAllowed!==false;
  const action=ready?payment.action || null:null;
  const completed=result({payment:paymentDTO(payment),action},payment.status!=='pending'?200:action?(created && !response.replayed?201:200):response.replayed && payment.action?200:202);
  await ctx.db.collection('idempotency').updateOne({actor:ctx.user._id.toHexString(),service:'S08',key:ctx.req.get('Idempotency-Key')},{$set:{response:completed}});
  return {...completed,...(response.replayed?{replayed:true}:{})};
}
