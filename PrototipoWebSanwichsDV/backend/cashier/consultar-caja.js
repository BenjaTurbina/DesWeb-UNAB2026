import { z } from 'zod';
import { date, paging, parse, period } from '../lib/validation.js';
import { result } from '../lib/errors.js';
import { receiptLink } from '../lib/receipt-links.js';

const documentLink=receiptLink;

// La sesión identifica al cajero para mostrar solamente las ventas de su caja.
export default async function consultarCaja(ctx) {
  const query = parse(z.strictObject({ date, ...paging }), ctx.req.query, 'query');
  const sales = await ctx.db.collection('sales').find({ cashierId: ctx.user._id, confirmedAt: period(query.date) }).sort({ confirmedAt: -1, _id: -1 }).toArray();
  const ownRegisters = await ctx.db.collection('cashRegisters').find({ cashierId: ctx.user._id }).toArray();
  const receipts = sales.length ? await ctx.db.collection('receipts').find({ saleId: { $in: sales.map(sale => sale._id) } }).toArray() : [];
  const orders = sales.length ? await ctx.db.collection('orders').find({ _id: { $in: sales.map(sale => sale.orderId) } }, { projection: { _id: 1, number: 1, status: 1 } }).toArray() : [];
  const receiptBySale = new Map(receipts.map(receipt => [receipt.saleId.toHexString(), receipt]));
  const orderById = new Map(orders.map(order => [order._id.toHexString(), order]));
  const page = sales.slice((query.page - 1) * query.limit, query.page * query.limit);
  const payments = page.length ? await ctx.db.collection('payments').find({ _id: { $in: page.map(sale => sale.paymentId) } }, { projection: { _id: 1, orderId: 1, status: 1, provider: 1 } }).toArray() : [];
  const paymentById = new Map(payments.map(payment => [payment._id.toHexString(), payment]));
  const total = sales.length;
  return result({
    date: query.date, timeZone: 'America/Santiago',
    registers: ownRegisters.map(register => ({ id: register._id.toHexString(), name: register.name, active: register.active })),
    summary: {
      salesCount: total, collectedTotal: sales.reduce((sum, sale) => sum + sale.total, 0),
      issuedReceiptsCount: receipts.length, pendingReceiptsCount: total - receipts.length,
      cancelledSalesCount: sales.filter(sale => orderById.get(sale.orderId.toHexString())?.status === 'cancelled').length
    },
    sales: page.map(sale => {
      const receipt = receiptBySale.get(sale._id.toHexString()), order = orderById.get(sale.orderId.toHexString());
      const payment = paymentById.get(sale.paymentId.toHexString());
      const verifiedPayment = payment?.orderId?.equals(sale.orderId) ? payment : null;
      return {
        id: sale._id.toHexString(), number: sale.number, total: sale.total, currency: sale.currency, confirmedAt: sale.confirmedAt,
        cashRegisterId: sale.cashRegisterId.toHexString(),
        order: { number: order?.number || null, status: order?.status || null },
        payment: { status: verifiedPayment?.status || null, provider: verifiedPayment?.provider || null },
        canRequestReceipt: verifiedPayment?.status === 'approved' && !receipt,
        receipt: receipt ? { number: receipt.number, issuedAt: receipt.issuedAt, documentUrl: documentLink(receipt.documentUrl), emailStatus: receipt.emailStatus } : null
      };
    })
  }, 200, { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) });
}
