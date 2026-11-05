import { DateTime } from 'luxon';
import { filters, parse, period } from '../lib/validation.js';
import { result } from '../lib/errors.js';

export default async function consultarReporte(ctx) {
  const q = parse(filters.reports, ctx.req.query, 'query');
  const range = period(q.from, q.to);
  const sales = await ctx.db.collection('sales').find({ confirmedAt: range }).toArray();
  const receipts = await ctx.db.collection('receipts').find({ issuedAt: range }).toArray();
  const ids = [...sales.map(s => s.orderId), ...receipts.map(r => r.orderId)];
  const orders = await ctx.db.collection('orders').find({ _id: { $in: ids } }).toArray();
  const byId = new Map(orders.map(o => [o._id.toHexString(), o]));
  const valid = sales.filter(s => byId.get(s.orderId.toHexString())?.status !== 'cancelled');
  const collectedTotal = sales.reduce((sum, s) => sum + s.total, 0);
  const commercialSalesTotal = valid.reduce((sum, s) => sum + s.total, 0);
  const series = new Map(), sold = new Map();
  for (const sale of valid) {
    const local = DateTime.fromJSDate(sale.confirmedAt, { zone: 'America/Santiago' });
    const bucket = q.groupBy === 'hour' ? local.startOf('hour').toISO() : local.toISODate();
    const current = series.get(bucket) || { bucket, amount: 0, salesCount: 0 };
    current.amount += sale.total; current.salesCount++; series.set(bucket, current);
    for (const item of byId.get(sale.orderId.toHexString()).items) {
      const productId = item.productId.toHexString();
      const currentItem = sold.get(productId) || { productId, name: item.name, quantity: 0 };
      currentItem.quantity += item.quantity; sold.set(productId, currentItem);
    }
  }
  return result({ period: { from: q.from, to: q.to, timeZone: 'America/Santiago' }, summary: { validSalesCount: valid.length, issuedReceiptsCount: receipts.length, commercialSalesTotal, collectedTotal, refundedTotal: 0, netCollected: collectedTotal, averageValidSale: valid.length ? Math.round(commercialSalesTotal / valid.length) : 0 }, series: [...series.values()].sort((a, b) => a.bucket.localeCompare(b.bucket)), bestSeller: [...sold.values()].sort((a, b) => b.quantity - a.quantity)[0] || null, documents: receipts.map(r => { const order = byId.get(r.orderId.toHexString()); return { id: r._id.toHexString(), number: r.number, orderId: r.orderId.toHexString(), issuedAt: r.issuedAt, total: r.total, purchaseStatus: order.status, ...(order.cancellation ? { cancellationReason: order.cancellation.reason } : {}) }; }) });
}
