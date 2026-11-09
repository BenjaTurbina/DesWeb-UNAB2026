import { randomUUID } from 'node:crypto';
import { transaction } from '../db.js';
import { ensure } from '../lib/errors.js';
import { decrypt } from '../lib/encryption.js';

// Reserva un tiempo para comprobar el pago sin que otra solicitud lo procese a la vez.
export async function withPaymentLease(ctx,paymentId,work) {
  const lease=randomUUID();
  const payment=await transaction(ctx,async session=>{
    const value=await ctx.db.collection('payments').findOne({_id:paymentId},{session});
    ensure(value,404,'RESOURCE_NOT_FOUND','El intento de pago no está disponible.');
    ensure(!value.processingUntil || value.processingUntil<=new Date(),409,'PAYMENT_CHECK_PENDING','El pago está siendo comprobado. Espera un momento antes de reintentar.');
    await ctx.db.collection('payments').updateOne({_id:paymentId},{$set:{processingLease:lease,processingUntil:new Date(Date.now()+60000)}},{session});
    return {...value,processingLease:lease};
  });
  try {return await work(payment);}
  finally {await ctx.db.collection('payments').updateOne({_id:paymentId,processingLease:lease},{$unset:{processingLease:'',processingUntil:''}});}
}

export function webpayLinkExpired(payment) {
  const expires=payment.gatewayExpiresAt || (payment.createdAt instanceof Date?new Date(payment.createdAt.getTime()+5*60000):null);
  return expires?Date.now()>=expires.getTime():false;
}

// Revisa el estado en el proveedor y decide si el intento puede cerrarse para comenzar otro.
export async function inspectAttempt(ctx,paymentId,{abort=false}={}) {
  return withPaymentLease(ctx,paymentId,async payment=>{
    const providerToken=decrypt(payment.encryptedProviderToken);
    const checked=await ctx.adapters.verifyPayment(payment,{providerToken,readOnly:true});
    ensure(checked.reference===payment.providerReference && checked.amount===payment.amount && checked.currency===payment.currency,409,'PAYMENT_MISMATCH','La referencia o el importe no corresponden al pedido.');
    const replaceable=payment.active && payment.status==='pending' && !payment.confirmationRequestedAt && checked.providerStatus==='INITIALIZED' && (abort || payment.gatewayOpenedAt || webpayLinkExpired(payment));
    if(replaceable) {
      const changed=await ctx.db.collection('payments').updateOne({_id:payment._id,processingLease:payment.processingLease,active:true},{$set:{status:'declined',active:false,verificationPending:false,closedReason:abort?'aborted':'link_replaced',closedAt:new Date()}});
      ensure(changed.matchedCount===1,409,'PAYMENT_CHECK_PENDING','El estado del pago cambió durante la comprobación. Actualiza el pedido.');
      return {checked,replaced:true};
    }
    return {checked,replaced:false};
  });
}
