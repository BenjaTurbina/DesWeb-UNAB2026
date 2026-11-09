import { z } from 'zod';
import { parse, oid } from '../../lib/validation.js';
import { ensure, result } from '../../lib/errors.js';
import { idempotent } from '../../lib/idempotency.js';

export default async function emitirYEnviarBoleta(ctx) {
  parse(z.strictObject({}), ctx.req.body);
  const saleId = oid(ctx.req.params.saleId);
  return idempotent(ctx, 'S14', { saleId: saleId.toHexString() }, async session => {
    const sale = await ctx.db.collection('sales').findOne({ _id: saleId }, { session });
    ensure(sale, 404, 'RESOURCE_NOT_FOUND', 'La venta no está disponible.');
    ensure(ctx.serviceIdentity || sale.cashierId?.equals(ctx.user?._id), 404, 'RESOURCE_NOT_FOUND', 'La venta no está disponible para esta caja.');
    const receipt = await ctx.db.collection('receipts').findOne({ saleId }, { session });
    // Si la boleta ya existe, devuelve el documento y su estado de envío.
    if (receipt) return result({ receipt: { id: receipt._id.toHexString(), number: receipt.number, saleId: saleId.toHexString(), issuedAt: receipt.issuedAt, documentUrl: receipt.documentUrl }, emailDelivery: { status: receipt.emailStatus } });
    // El trabajador de facturación genera el documento según el emisor configurado.
    const job = await ctx.db.collection('jobs').findOneAndUpdate({ type: 'issue_receipt', resourceId: saleId }, { $setOnInsert: { status: 'queued', createdAt: new Date() } }, { session, upsert: true, returnDocument: 'after' });
    return result({ job: { id: job._id.toHexString(), type: 'issue_receipt', saleId: saleId.toHexString(), status: job.status } }, 202);
  });
}
