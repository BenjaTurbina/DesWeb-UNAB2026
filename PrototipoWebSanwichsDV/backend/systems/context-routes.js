import { result } from '../lib/errors.js';
import { orderDTO } from '../lib/dto.js';
import { ownOrder } from '../domain/orders.js';

// Consultas auxiliares de integración; no reemplazan ni renumeran S01-S20.
export const contextRoutes = [
  ['C01','get','/catalog-context',async ctx => {
    const branches = await ctx.db.collection('branches').find({ active: true }).toArray();
    const promotions = await ctx.db.collection('promotions').find({ active: true, startsAt: { $lte: new Date() }, endsAt: { $gt: new Date() } }).toArray();
    return result({ branches: branches.map(({ _id, slug, name, address, pickupEnabled, deliveryEnabled }) => ({ id: _id.toHexString(), slug, name, address, pickupEnabled, deliveryEnabled })), promotions: promotions.map(({ _id, name, productId, requiredUnits, chargedUnits, weekday }) => ({ id: _id.toHexString(), name, productId: productId.toHexString(), requiredUnits, chargedUnits, weekday })) });
  }],
  ['C02','get','/me/orders/:orderId',async ctx => result(orderDTO(await ownOrder(ctx, ctx.req.params.orderId))),['client']]
];
