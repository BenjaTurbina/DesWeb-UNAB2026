import { transaction } from '../db.js';
import { enqueueEvent } from './events.js';
import { stockCommand, inventoryCommand } from './stock.js';
import { decrypt } from '../lib/encryption.js';
import confirmarPago from '../services/interno/s13-confirmar-pago.js';
import { prepareAccountEmail } from './account-mail.js';
import { sendEmail, accountEmailEnabled, mailConfigured } from '../integrations/mail.js';
import { purgeClosedOrderAddresses } from '../privacy/retention.js';
import { projectEvent, receiptSnapshot } from '../reporting/projections.js';
import { localReceiptsEnabled,receiptEmailEnabled,testReceipt,receiptText } from '../billing/test-receipts.js';
import { recoverPaymentStarts } from '../domain/payment-start.js';

// Revisa si el evento ya fue atendido antes de actualizar inventario, despacho o boletas.
export async function consumeEvent(ctx, event) {
  return transaction(ctx, async session => {
    if (await ctx.db.collection('integrationInbox').findOne({ _id: event._id }, { session })) return;
    if (ctx.system === 'reporting') {
      await projectEvent(ctx.db, event, session);
      await ctx.db.collection('integrationInbox').insertOne({ _id: event._id, type: event.type, processedAt: new Date() }, { session });
      return;
    }
    const order = await ctx.db.collection('orders').findOne({ _id: event.data.orderId }, { session });
    if (ctx.system === 'inventory') {
      if (event.type === 'orders.cancelled' || (event.type === 'payments.approved' && order?.status === 'cancelled')) await stockCommand(ctx.db, { operation: 'release', orderId: event.data.orderId }, session);
      else if (event.type === 'payments.approved') await stockCommand(ctx.db, { operation: 'consume', orderId: event.data.orderId }, session);
    }
    if (ctx.system === 'dispatch' && order) {
      await ctx.db.collection('dispatchQueue').updateOne({ orderId: order._id }, { $set: { number: order.number, receivedAt: order.receivedAt, eligible: order.status === 'payment_confirmed' && !order.delivery.deliveredAt, updatedAt: new Date() } }, { upsert: true, session });
      if(['payments.approved','orders.cancelled','orders.delivered'].includes(event.type)) {
        const counter=await ctx.db.collection('dispatchCounters').findOneAndUpdate({_id:'events'},{$inc:{sequence:1}},{upsert:true,returnDocument:'after',session});
        await ctx.db.collection('dispatchEvents').insertOne({_id:event._id,sequence:counter.sequence,branchId:order.delivery.branchId,orderId:order._id,number:order.number,type:order.delivery.deliveredAt?'ORDER_DELIVERED':order.status==='payment_confirmed'?'ORDER_PAID':'ORDER_CANCELLED',createdAt:new Date()},{session});
      }
    }
    if (ctx.system === 'billing' && event.type === 'payments.approved') await ctx.db.collection('jobs').updateOne({ type: 'issue_receipt', resourceId: event.data.saleId }, { $setOnInsert: { status: 'queued', createdAt: new Date(), nextAttemptAt: new Date() } }, { upsert: true, session });
    await ctx.db.collection('integrationInbox').insertOne({ _id: event._id, type: event.type, processedAt: new Date() }, { session });
  });
}
// Toma un aviso pendiente, intenta enviarlo y programa otro intento si ocurre un error.
async function deliverOne(ctx) {
  const now = new Date();
  const event = await ctx.db.collection('integrationOutbox').findOneAndUpdate({ status: { $in: ['queued','retry','processing'] }, nextAttemptAt: { $lte: now }, $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }] }, { $set: { status: 'processing', leaseUntil: new Date(Date.now() + 30000) }, $inc: { attempts: 1 } }, { sort: { createdAt: 1 }, returnDocument: 'after' });
  if (!event) return false;
  try {
    await ctx.transport.rpc(event.target, '/internal/events', event);
    await ctx.db.collection('integrationOutbox').updateOne({ _id: event._id }, { $set: { status: 'delivered', deliveredAt: new Date() }, $unset: { leaseUntil: '', lastError: '' } });
  } catch (error) {
    await ctx.db.collection('integrationOutbox').updateOne({ _id: event._id }, { $set: { status: 'retry', nextAttemptAt: new Date(Date.now() + Math.min(300000, 1000 * 2 ** Math.min(event.attempts, 8))), lastError: String(error.code || 'DEPENDENCY_UNAVAILABLE') }, $unset: { leaseUntil: '' } });
  }
  return true;
}
// Anula los pedidos que agotaron el plazo de pago y libera sus productos reservados.
export async function expireOrders(ctx) {
  const pending = await ctx.db.collection('orders').find({ status: 'pending_payment', paymentExpiresAt: { $lte: new Date() } }).limit(20).toArray();
  for (const order of pending) await transaction(ctx, async session => {
    const changed = await ctx.db.collection('orders').updateOne({ _id: order._id, status: 'pending_payment' }, { $set: { status: 'cancelled', cancellation: { reason: 'Vencimiento del plazo de pago de 15 minutos.', cancelledAt: new Date(), cancelledBySystem: 'orders' } }, $inc: { revision: 1 } }, { session });
    if (!changed.modifiedCount) return;
    await inventoryCommand(ctx, { operation: 'release', orderId: order._id }, session);
    await enqueueEvent(ctx, 'orders.cancelled', order._id, { orderId: order._id }, session);
  });
}
// Procesa las tareas de correo y boletas sin hacer esperar a la solicitud del navegador.
export async function workJob(ctx, type) {
  const now = new Date();
  const readyMail=ctx.system==='clients' && ['verify_email','activate_staff','activate_client','recover_password'].includes(type) && accountEmailEnabled() && mailConfigured() && /^[a-f\d]{64}$/i.test(process.env.INTEGRATION_ENCRYPTION_KEY || '');
  const readyReceipt=ctx.system==='billing' && (type==='issue_receipt' && localReceiptsEnabled() || type==='send_receipt' && receiptEmailEnabled() && mailConfigured());
  const due=[{ nextAttemptAt: { $exists: false } }, { nextAttemptAt: { $lte: now } }, ...(readyMail || readyReceipt?[{status:'waiting_configuration'}]:[])];
  const job = await ctx.db.collection('jobs').findOneAndUpdate({ type, status: { $in: ['queued','retry','waiting_configuration','processing'] }, $and: [{ $or: due }, { $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }] }] }, { $set: { status: 'processing', leaseUntil: new Date(Date.now() + 60000) }, $inc: { attempts: 1 } }, { returnDocument: 'after' });
  if (!job) return;
  const leasedJob={type,_id:job._id,generation:job.generation===undefined?{$exists:false}:job.generation};
  try {
    if (['verify_email','activate_staff','activate_client','recover_password'].includes(type)) await prepareAccountEmail(ctx, job);
    else if (type === 'issue_receipt') {
      if (!localReceiptsEnabled() && process.env.INTEGRATION_DELIVERY_ENABLED !== 'true') throw Object.assign(new Error('Emisor pendiente de habilitación.'), { code: 'INTEGRATION_NOT_CONFIGURED' });
      const sale = await ctx.db.collection('sales').findOne({ _id: job.resourceId });
      if (!sale) throw new Error('Venta no disponible.');
      let receipt = await ctx.db.collection('receipts').findOne({ saleId: sale._id });
      if (!receipt) {
        const order = await ctx.db.collection('orders').findOne({ _id: sale.orderId });
        if(localReceiptsEnabled()) receipt=testReceipt(sale,order);
        else {
          const result = await ctx.adapters.issueReceipt({ saleId: sale._id.toHexString(), orderId: order._id.toHexString(), orderNumber: order.number, total: sale.total, currency: sale.currency, items: order.items, idempotencyKey: `receipt:${sale._id}` });
          receipt = { saleId: sale._id, orderId: order._id, total: sale.total, ...result, issuedAt: new Date(result.issuedAt), emailStatus: 'queued' };
        }
        await ctx.db.collection('receipts').updateOne({ saleId: sale._id }, { $setOnInsert: receipt }, { upsert: true });
      }
      receipt = await ctx.db.collection('receipts').findOne({ saleId: sale._id });
      await transaction(ctx, async session => {
        await enqueueEvent(ctx, 'receipts.issued', receipt._id, { orderId: receipt.orderId, receipt: receiptSnapshot(receipt) }, session);
        await ctx.db.collection('jobs').updateOne({ type: 'send_receipt', resourceId: sale._id }, { $setOnInsert: { status: 'queued', createdAt: new Date() } }, { upsert: true, session });
      });
    } else if (type === 'send_receipt') {
      if (!receiptEmailEnabled()) throw Object.assign(new Error('Correo de comprobantes pendiente de habilitación.'), { code: 'INTEGRATION_NOT_CONFIGURED' });
      const receipt = await ctx.db.collection('receipts').findOne({ saleId: job.resourceId });
      const order = await ctx.db.collection('orders').findOne({ _id: receipt.orderId });
      if(receipt.emailStatus==='sent') {
        await ctx.db.collection('jobs').updateOne(leasedJob,{$set:{status:'completed',completedAt:new Date()},$unset:{leaseUntil:'',lastError:''}});return;
      }
      const sent = await (ctx.adapters?.sendReceiptEmail || sendEmail)({ to: order.contact.email, subject: receipt.provider==='local_test'?'Tu comprobante de prueba de SandwichDV':'Tu boleta de SandwichDV', text: receipt.provider==='local_test'?receiptText(receipt):`Boleta ${receipt.number}: ${receipt.documentUrl}`, idempotencyKey: `receipt-email:${receipt.saleId}` });
      await ctx.db.collection('receipts').updateOne({ _id: receipt._id }, { $set: { emailStatus: 'sent', emailProviderMessageId: sent.providerMessageId } });
    }
    await ctx.db.collection('jobs').updateOne(leasedJob, { $set: { status: 'completed', completedAt: new Date() }, $unset: { leaseUntil: '', lastError: '' } });
  } catch (error) {
    const waiting = error.code === 'INTEGRATION_NOT_CONFIGURED';
    await ctx.db.collection('jobs').updateOne(leasedJob, { $set: { status: ['CHALLENGE_EXPIRED','ACCOUNT_CHANGED'].includes(error.code) ? 'expired' : waiting ? 'waiting_configuration' : 'retry', nextAttemptAt: new Date(Date.now() + Math.min(3600000, 60000 * 2 ** Math.min(job.attempts || 1, 6))), lastError: String(error.code || 'JOB_FAILED') }, $unset: { leaseUntil: '' } });
  }
}
// Consulta los pagos pendientes para recuperar confirmaciones cuya respuesta no llegó.
async function reconcileOne(ctx) {
  const payments = await ctx.db.collection('payments').find({ status: 'pending', provider: 'webpay_integration', encryptedProviderToken: { $exists: true }, $or: [{ lastReconciledAt: { $exists: false } }, { lastReconciledAt: { $lt: new Date(Date.now() - 60000) } }] }).limit(1).toArray();
  const payment = payments[0]; if (!payment) return;
  await ctx.db.collection('payments').updateOne({ _id: payment._id }, { $set: { lastReconciledAt: new Date() } });
  const providerToken = decrypt(payment.encryptedProviderToken);
  const checked = await ctx.adapters.verifyPayment(payment, { providerToken, readOnly: true });
  if (checked.status === 'pending') return;
  await confirmarPago({ ...ctx, readOnlyPayment:true, serviceIdentity: 'payment', req: { params: { paymentId: payment._id.toHexString() }, body: { providerEventId: `reconcile:${payment._id}`, providerToken } } });
}
export function startWorker(ctx) {
  let busy = false, delivering = false, nextPrivacyRun=0;
  const deliveryTimer = setInterval(async () => {
    if (!['orders','payments','billing'].includes(ctx.system)) return;
    if (delivering) return; delivering = true;
    try { for (let count=0; count<10 && await deliverOne(ctx); count++); }
    catch { /* El outbox conserva el evento y su lease para recuperar el envío. */ }
    finally { delivering = false; }
  }, 250); deliveryTimer.unref();
  const timer = setInterval(async () => {
    if (busy) return; busy = true;
    try {
      if (ctx.system === 'orders') await expireOrders(ctx);
      if(ctx.system==='orders' && Date.now()>=nextPrivacyRun) {await purgeClosedOrderAddresses(ctx);nextPrivacyRun=Date.now()+3600000;}
      if (ctx.system === 'payments') { await recoverPaymentStarts(ctx); await reconcileOne(ctx); }
      if (ctx.system === 'billing') for (const type of ['issue_receipt','send_receipt']) await workJob(ctx, type);
      if (ctx.system === 'clients') for (const type of ['verify_email','activate_staff','activate_client','recover_password']) await workJob(ctx, type);
    } catch { /* El estado duradero permite reintentar sin perder trabajos ni exponer secretos. */ }
    finally { busy = false; }
  }, 1500); timer.unref();
  return () => { clearInterval(timer); clearInterval(deliveryTimer); };
}
