import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { parse, id, oid } from '../../lib/validation.js';
import { ensure, result } from '../../lib/errors.js';
import { idempotent } from '../../lib/idempotency.js';
import { orderDTO } from '../../lib/dto.js';
import { calculateQuote, quoteFingerprint, nextNumber } from '../../domain/orders.js';
import { inventoryCommand } from '../../systems/stock.js';
import { enqueueEvent } from '../../systems/events.js';
import { withCheckoutProducts } from '../../domain/checkout-queue.js';

export default async function registrarPedido(ctx) {
  const data = parse(z.strictObject({ quoteId: id }), ctx.req.body);
  const queuedQuote = await ctx.db.collection('quotes').findOne({ _id: oid(data.quoteId), clientId: ctx.user._id });
  // Espera el turno de estos productos antes de abrir la transacción.
  // Si la misma solicitud ya creó un pedido, se devuelve ese resultado.
  return withCheckoutProducts(ctx.db, queuedQuote?.items.map(item => item.productId) || [], () => idempotent(ctx, 'S07', data, async session => {
    const quote = await ctx.db.collection('quotes').findOne({ _id: oid(data.quoteId), clientId: ctx.user._id }, { session });
    ensure(quote, 404, 'RESOURCE_NOT_FOUND', 'La cotización no está disponible.');
    ensure(quote.expiresAt > new Date(), 409, 'QUOTE_EXPIRED', 'La cotización venció; vuelve a cotizar.');
    // Vuelve a calcular la cotización para detectar cambios de precio, stock o entrega.
    const recalculated = await calculateQuote(ctx, quote.input, session);
    ensure(quoteFingerprint(quote) === quoteFingerprint(recalculated), 409, 'QUOTE_CHANGED', 'Las condiciones cambiaron; vuelve a cotizar.');
    for (const line of recalculated.items) await ctx.db.collection('products').updateOne({ _id: line.productId }, { $inc: { checkoutRevision: 1 } }, { session });
    const client = await ctx.db.collection('clients').findOne({ _id: ctx.user._id }, { session });
    const _id = new ObjectId();
    const order = { _id, clientId: ctx.user._id, quoteId: quote._id, number: nextNumber('PED', _id), status: 'pending_payment', ...recalculated, contact: { name: ctx.user.name, email: ctx.user.email, phone: client.phone }, receivedAt: new Date(), paymentExpiresAt: new Date(Date.now() + 15 * 60000) };
    // Reserva los productos antes de guardar el pedido pendiente de pago.
    await inventoryCommand(ctx, { operation: 'reserve', quoteId:quote._id,idempotencyKey:ctx.req.get('Idempotency-Key'),orderId: _id, branchId: order.delivery.branchId, items: order.items, expiresAt: order.paymentExpiresAt }, session);
    await ctx.db.collection('orders').insertOne(order, { session });
    await enqueueEvent(ctx, 'orders.created', _id, { orderId: _id }, session);
    return result({ order: orderDTO(order) }, 201);
  }));
}
