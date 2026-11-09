import { DateTime } from 'luxon';
import { z } from 'zod';
import { ensure } from '../lib/errors.js';
import { parse, id } from '../lib/validation.js';
import { transaction } from '../db.js';

const zone = 'America/Santiago';
const identifier = value => value?.toHexString?.() || String(value);
const money = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const saleSchema = z.strictObject({ saleId: id, orderId: id, total: money, confirmedAt: z.date(), cancelled: z.boolean(), items: z.array(z.strictObject({ productId: id, name: z.string().max(100), quantity: z.number().int().min(1).max(99), unitPrice: money })).max(100) });
const receiptSchema = z.strictObject({ id, saleId: id, orderId: id, number: z.string().max(100), total: money, issuedAt: z.date() });

// Prepara los datos de la venta que se necesitan para los reportes.
export function saleSnapshot(sale, order) {
  return parse(saleSchema, { saleId: identifier(sale._id), orderId: identifier(sale.orderId), total: sale.total, confirmedAt: sale.confirmedAt, cancelled: order.status === 'cancelled', items: order.items.map(item => ({ productId: identifier(item.productId), name: item.name, quantity: item.quantity, unitPrice: item.unitPrice })) });
}
export function receiptSnapshot(receipt) {
  return parse(receiptSchema, { id: identifier(receipt._id), saleId: identifier(receipt.saleId), orderId: identifier(receipt.orderId), number: receipt.number, total: receipt.total, issuedAt: receipt.issuedAt });
}

async function adjustBuckets(db, date, changes, items, session) {
  const local = DateTime.fromJSDate(date, { zone }), day = local.toISODate();
  for (const kind of ['day', 'hour']) {
    const bucket = kind === 'day' ? day : local.startOf('hour').toISO();
    const increments = { ...changes };
    for (const item of items || []) increments[`products.${item.productId}.quantity`] = item.quantity;
    const names = Object.fromEntries((items || []).map(item => [`products.${item.productId}.name`, item.name]));
    await db.collection('daily_sales_summary').updateOne({ _id: `${kind}:${bucket}` }, { $setOnInsert: { kind, day, bucket }, $inc: increments, $set: { ...names, updatedAt: new Date() } }, { upsert: true, session });
  }
}

// Actualiza los totales según ventas, anulaciones y boletas, comprobando los eventos ya registrados.
export async function projectEvent(db, event, session) {
  const options = { session };
  if (event.type === 'payments.approved') {
    const sale = parse(saleSchema, event.data.sale);
    ensure(sale.orderId === identifier(event.data.orderId) && sale.saleId === identifier(event.data.saleId), 422, 'REPORT_EVENT_INVALID', 'El evento comercial no coincide con su recurso.');
    const previous = await db.collection('reportingSales').findOne({ _id: sale.orderId }, options);
    if (previous?.saleId) {
      ensure(previous.saleId === sale.saleId, 409, 'REPORT_EVENT_CONFLICT', 'El pedido ya tiene una venta consolidada.');
      if(sale.cancelled && !previous.cancelled) await projectEvent(db,{type:'orders.cancelled',data:{orderId:sale.orderId}},session);
      return;
    }
    const cancelled = Boolean(previous?.cancelled || sale.cancelled);
    await db.collection('reportingSales').updateOne({ _id: sale.orderId }, { $set: { ...sale, cancelled } }, { ...options, upsert: true });
    await adjustBuckets(db, sale.confirmedAt, { collectedTotal: sale.total, commercialSalesTotal: cancelled ? 0 : sale.total, salesCount: cancelled ? 0 : 1 }, cancelled ? [] : sale.items, session);
  } else if (event.type === 'orders.cancelled') {
    const orderId = parse(id, identifier(event.data.orderId));
    const previous = await db.collection('reportingSales').findOne({ _id: orderId }, options);
    if (previous?.cancelled) return;
    await db.collection('reportingSales').updateOne({ _id: orderId }, { $set: { cancelled: true } }, { ...options, upsert: true });
    if (previous?.saleId) await adjustBuckets(db, previous.confirmedAt, { commercialSalesTotal: -previous.total, salesCount: -1 }, previous.items.map(item => ({ ...item, quantity: -item.quantity })), session);
  } else if (event.type === 'receipts.issued') {
    const receipt = parse(receiptSchema, event.data.receipt);
    ensure(receipt.orderId === identifier(event.data.orderId), 422, 'REPORT_EVENT_INVALID', 'El documento no coincide con su pedido.');
    if (await db.collection('reportingReceipts').findOne({ _id: receipt.id }, options)) return;
    await db.collection('reportingReceipts').insertOne({ _id: receipt.id, ...receipt }, options);
    await adjustBuckets(db, receipt.issuedAt, { issuedReceiptsCount: 1 }, [], session);
  }
}

// Incorpora las ventas y boletas anteriores por lotes, sin sumar otra vez las ya procesadas.
export async function initializeReporting(db, client) {
  if (await db.collection('reportingState').findOne({ _id: 'backfill-v1', completed: true })) return;
  let after;
  for (;;) {
    const sales = await db.collection('sales').find(after ? { _id: { $gt: after } } : {}).sort({ _id: 1 }).limit(100).toArray();
    if (!sales.length) break;
    for (const sale of sales) await transaction({ db, client }, async session => {
      const order = await db.collection('orders').findOne({ _id: sale.orderId }, { session });
      ensure(order, 409, 'REPORT_BACKFILL_INVALID', 'Existe una venta sin pedido; revisa la integridad antes de iniciar.');
      await projectEvent(db, { type: 'payments.approved', data: { orderId: sale.orderId, saleId: sale._id, sale: saleSnapshot(sale, order) } }, session);
    });
    after = sales.at(-1)._id;
  }
  after = undefined;
  for (;;) {
    const receipts = await db.collection('receipts').find(after ? { _id: { $gt: after } } : {}).sort({ _id: 1 }).limit(100).toArray();
    if (!receipts.length) break;
    for (const receipt of receipts) await transaction({ db, client }, session => projectEvent(db, { type: 'receipts.issued', data: { orderId: receipt.orderId, receipt: receiptSnapshot(receipt) } }, session));
    after = receipts.at(-1)._id;
  }
  await db.collection('reportingState').updateOne({ _id: 'backfill-v1' }, { $set: { completed: true, completedAt: new Date() } }, { upsert: true });
}
