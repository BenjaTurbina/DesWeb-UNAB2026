import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { parse, text, oid } from '../../lib/validation.js';
import { ensure, result } from '../../lib/errors.js';
import { transaction } from '../../db.js';
import { saleDTO } from '../../lib/dto.js';
import { nextNumber } from '../../domain/orders.js';
import { enqueueEvent } from '../../systems/events.js';
import { saleSnapshot } from '../../reporting/projections.js';
import { withPaymentLease } from '../../domain/payment-attempts.js';

async function replay(ctx, event, paymentId, session) {
  ensure(event.paymentId.equals(paymentId), 409, 'PAYMENT_EVENT_CONFLICT', 'El evento corresponde a otro pago.');
  const saleOrderId = event.response.data.sale?.orderId;
  const order = saleOrderId ? await ctx.db.collection('orders').findOne({ _id: new ObjectId(saleOrderId) }, { session }) : null;
  return { ...event.response, status: 200, data: { ...event.response.data, preparationAllowed: event.response.data.payment.status === 'approved' && order?.status === 'payment_confirmed' && !order.delivery?.deliveredAt } };
}

export default async function confirmarPago(ctx) {
  const paymentId = oid(ctx.req.params.paymentId);
  const input = parse(z.strictObject({ providerEventId: text(1, 200), providerToken: z.string().min(1).max(2048) }), ctx.req.body);
  const payment = await ctx.db.collection('payments').findOne({ _id: paymentId });
  ensure(payment, 404, 'RESOURCE_NOT_FOUND', 'El pago no está disponible.');
  const eventFilter = { provider: payment.provider, providerEventId: input.providerEventId };
  const previous = await ctx.db.collection('paymentEvents').findOne(eventFilter);
  if (previous && previous.response.data.payment.status !== 'pending') return replay(ctx, previous, paymentId);
  if(payment.provider==='webpay_integration' && !ctx.paymentLease) return withPaymentLease(ctx,paymentId,leased=>confirmarPago({...ctx,paymentLease:leased.processingLease}));
  if(payment.provider==='webpay_integration' && payment.active!==false && !ctx.readOnlyPayment && !payment.confirmationRequestedAt) {
    const started=await ctx.db.collection('payments').updateOne({_id:paymentId,processingLease:ctx.paymentLease},{$set:{confirmationRequestedAt:new Date(),verificationPending:true}});
    ensure(started.matchedCount===1,409,'PAYMENT_CHECK_PENDING','La comprobación del pago cambió. Actualiza el estado del pedido.');
  }
  // Si se perdió una respuesta, se consulta el estado antes de volver a confirmar el pago.
  const checked = await ctx.adapters.verifyPayment(payment, {...input,...(ctx.readOnlyPayment || payment.confirmationRequestedAt?{readOnly:true}:{})});
  // Compara la referencia, el monto y la moneda con el pago registrado.
  ensure(checked.reference === payment.providerReference && checked.amount === payment.amount && checked.currency === payment.currency, 409, 'PAYMENT_MISMATCH', 'La referencia o el importe no corresponden al pedido.');
  if(payment.active===false && checked.status==='pending') return result({payment:{id:paymentId.toHexString(),status:payment.status},sale:null,preparationAllowed:false});
  return transaction(ctx, async session => {
    const repeated = await ctx.db.collection('paymentEvents').findOne(eventFilter, { session });
    if (repeated && repeated.response.data.payment.status !== 'pending') return replay(ctx, repeated, paymentId, session);
    if (repeated) ensure(repeated.paymentId.equals(paymentId), 409, 'PAYMENT_EVENT_CONFLICT', 'El evento corresponde a otro pago.');
    const current = await ctx.db.collection('payments').findOne({ _id: paymentId }, { session });
    if(ctx.paymentLease) ensure(current.processingLease===ctx.paymentLease && current.processingUntil>new Date(),409,'PAYMENT_CHECK_PENDING','La comprobación de pago venció. Actualiza el estado del pedido.');
    ensure(current.status !== 'approved' || checked.status === 'approved', 409, 'PAYMENT_STATE_CONFLICT', 'Un pago aprobado no puede retroceder de estado.');
    const order = await ctx.db.collection('orders').findOne({ _id: payment.orderId }, { session });
    ensure(order && order.amounts.total === checked.amount && order.amounts.currency === checked.currency, 409, 'PAYMENT_MISMATCH', 'El importe no corresponde al pedido.');
    let sale = await ctx.db.collection('sales').findOne({ orderId: order._id }, { session });
    let created = false;
    if (checked.status === 'approved' && !sale) {
      // Busca una caja activa cuyo cajero tenga la cuenta habilitada y verificada.
      const registers = await ctx.db.collection('cashRegisters').find({ active: true }, { session }).sort({ _id: 1 }).toArray();
      let cashRegister, cashier;
      for (const candidate of registers) {
        const ready = await ctx.db.collection('users').findOne({ _id: candidate.cashierId, role: 'cashier', active: true, activationStatus: 'ready', emailVerified: true }, { session });
        if (ready) { cashRegister = candidate; cashier = ready; break; }
      }
      ensure(cashier, 503, 'CASH_REGISTER_NOT_CONFIGURED', 'Falta configurar la caja y su cajero virtual.');
      const _id = new ObjectId();
      sale = { _id, number: nextNumber('VEN', _id), orderId: order._id, paymentId, cashRegisterId: cashRegister._id, cashierId: cashier._id, total: checked.amount, currency: checked.currency, confirmedAt: new Date() };
      await ctx.db.collection('sales').insertOne(sale, { session }); created = true;
      // Un pago recibido después de la anulación se registra, pero el pedido sigue anulado.
      await ctx.db.collection('orders').updateOne({ _id: order._id }, { $set: { ...(order.status !== 'cancelled' ? { status: 'payment_confirmed' } : {}), paymentId }, $inc: { revision: 1 } }, { session });
    }
    ensure(!sale || sale.paymentId.equals(paymentId), 409, 'PAYMENT_STATE_CONFLICT', 'El pedido ya registra otro pago aprobado.');
    await ctx.db.collection('payments').updateOne({ _id: paymentId }, { $set: { status: checked.status, active: checked.status !== 'declined', verificationPending: checked.status === 'pending', ...(checked.status === 'approved' ? { confirmedAt: current.confirmedAt || new Date() } : {}) } }, { session });
    const response = result({ payment: { id: paymentId.toHexString(), status: checked.status }, sale: saleDTO(sale), preparationAllowed: checked.status === 'approved' && order.status !== 'cancelled' && !order.delivery?.deliveredAt }, created ? 201 : 200);
    await ctx.db.collection('paymentEvents').updateOne(eventFilter, { $set: { paymentId, checkedAt: new Date(), response } }, { session, upsert: true });
    // Cuando se crea la venta, avisa a inventario, despacho, boletas y reportes.
    if (created) await enqueueEvent(ctx, 'payments.approved', paymentId, { paymentId, orderId: order._id, saleId: sale._id, sale: saleSnapshot(sale, order) }, session);
    return response;
  });
}
