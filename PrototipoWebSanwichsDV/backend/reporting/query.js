import { filters, parse, period } from '../lib/validation.js';
import { result } from '../lib/errors.js';

export default async function consultarReporte(ctx) {
  const q = parse(filters.reports, ctx.req.query, 'query'), range = period(q.from, q.to);
  // Consulta los resúmenes guardados para calcular el reporte del período.
  const days = await ctx.db.collection('daily_sales_summary').find({ kind: 'day', day: { $gte: q.from, $lte: q.to } }).sort({ bucket: 1 }).toArray();
  const buckets = q.groupBy === 'day' ? days : await ctx.db.collection('daily_sales_summary').find({ kind: 'hour', day: { $gte: q.from, $lte: q.to } }).sort({ bucket: 1 }).toArray();
  const sales = await ctx.db.collection('reportingSales').find({ confirmedAt: range }).sort({ confirmedAt: -1, _id: -1 }).limit(30).toArray();
  const receipts = await ctx.db.collection('reportingReceipts').find({ issuedAt: range }).sort({ issuedAt: -1, _id: -1 }).skip((q.documentsPage-1)*q.documentsLimit).limit(q.documentsLimit).toArray();
  const receiptSales = receipts.length ? await ctx.db.collection('reportingSales').find({ _id: { $in: receipts.map(row => row.orderId) } }).toArray() : [];
  const byOrder = new Map(receiptSales.map(row => [row._id, row]));
  const sum = key => days.reduce((total, row) => total + (row[key] || 0), 0), validSalesCount = sum('salesCount'), commercialSalesTotal = sum('commercialSalesTotal'), collectedTotal = sum('collectedTotal');
  // Suma las cantidades por producto para encontrar el más vendido del período.
  const products = new Map();
  for (const day of days) for (const [productId, item] of Object.entries(day.products || {})) {
    const previous = products.get(productId);
    products.set(productId, { productId, name: item.name, quantity: (previous?.quantity || 0) + item.quantity });
  }
  return result({
    period: { from: q.from, to: q.to, timeZone: 'America/Santiago' },
    summary: { validSalesCount, issuedReceiptsCount: sum('issuedReceiptsCount'), commercialSalesTotal, collectedTotal, refundedTotal: 0, netCollected: collectedTotal, averageValidSale: validSalesCount ? Math.round(commercialSalesTotal / validSalesCount) : 0 },
    series: buckets.filter(row => row.salesCount > 0).map(row => ({ bucket: row.bucket, amount: row.commercialSalesTotal, salesCount: row.salesCount })),
    bestSeller: [...products.values()].filter(row => row.quantity > 0).sort((a, b) => b.quantity - a.quantity || a.productId.localeCompare(b.productId))[0] || null,
    recentSales: sales.map(row => ({ saleId: row.saleId, orderId: row.orderId, total: row.total, settledAt: row.confirmedAt })),
    documents: receipts.map(row => ({ id: row.id, number: row.number, orderId: row.orderId, issuedAt: row.issuedAt, total: row.total, purchaseStatus: byOrder.get(row.orderId)?.cancelled ? 'cancelled' : 'payment_confirmed' })),
    documentsLimited: sum('issuedReceiptsCount') > q.documentsLimit,
    documentPagination: { page:q.documentsPage, limit:q.documentsLimit, total:sum('issuedReceiptsCount'), totalPages:Math.ceil(sum('issuedReceiptsCount')/q.documentsLimit) }
  });
}
