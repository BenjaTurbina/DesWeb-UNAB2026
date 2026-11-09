import { ObjectId } from 'mongodb';
import { parse, quoteInput } from '../../lib/validation.js';
import { linesDTO } from '../../lib/dto.js';
import { result } from '../../lib/errors.js';
import { calculateQuote } from '../../domain/orders.js';

export default async function cotizarPedido(ctx) {
  const input = parse(quoteInput, ctx.req.body);
  // Calcula precios, promociones y entrega desde los datos del servidor.
  const calculated = await calculateQuote(ctx, input);
  // La cotización queda guardada durante diez minutos para confirmar el pedido.
  const quote = { _id: new ObjectId(), clientId: ctx.user._id, input, ...calculated, rulesVersion: '1', createdAt: new Date(), expiresAt: new Date(Date.now() + 600000) };
  await ctx.db.collection('quotes').insertOne(quote);
  return result({ quoteId: quote._id.toHexString(), items: linesDTO(quote.items), delivery: quote.delivery, currency: 'CLP', subtotal: quote.amounts.subtotal, discount: quote.amounts.discount, total: quote.amounts.total, expiresAt: quote.expiresAt });
}
