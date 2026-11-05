import { ObjectId } from 'mongodb';
import { DateTime } from 'luxon';
import { ensure } from '../lib/errors.js';
import { oid } from '../lib/validation.js';
import { fingerprint } from '../lib/idempotency.js';
import { requireRoles } from '../lib/security.js';

export async function ownOrder(ctx, orderId, session) {
  const order = await ctx.db.collection('orders').findOne({ _id: oid(orderId) }, { session });
  ensure(order && (order.clientId.equals(ctx.user._id) || ctx.user.role === 'administrator'), 404, 'RESOURCE_NOT_FOUND', 'El pedido no está disponible.');
  return order;
}
function distance(a, b) {
  const rad = x => x * Math.PI / 180;
  const deltaLat = rad(a.latitude - b.latitude), deltaLng = rad(a.longitude - b.longitude);
  const value = Math.sin(deltaLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(deltaLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}
const normalized = v => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
export async function calculateQuote(ctx, input, session) {
  requireRoles(ctx, ['client']);
  const items = [];
  for (const line of input.items) {
    const product = await ctx.db.collection('products').findOne({ _id: oid(line.productId), visible: true, available: true }, { session });
    ensure(product, 409, 'PRODUCT_UNAVAILABLE', 'Un producto ya no está disponible.');
    let discount = 0;
    if (line.promotionId) {
      const now = new Date();
      const promotion = await ctx.db.collection('promotions').findOne({ _id: oid(line.promotionId), productId: product._id, active: true, startsAt: { $lte: now }, endsAt: { $gt: now } }, { session });
      ensure(promotion && (!promotion.weekday || promotion.weekday === DateTime.now().setZone('America/Santiago').weekday), 409, 'PROMOTION_NOT_APPLICABLE', 'La promoción ya no está vigente.');
      discount = Math.floor(line.quantity / promotion.requiredUnits) * (promotion.requiredUnits - promotion.chargedUnits) * product.price;
    }
    items.push({ productId: product._id, ...(line.promotionId ? { promotionId: oid(line.promotionId) } : {}), name: product.name, quantity: line.quantity, unitPrice: product.price, discount, lineTotal: line.quantity * product.price - discount });
  }
  let delivery;
  if (input.deliveryMethod === 'pickup') {
    const branch = await ctx.db.collection('branches').findOne({ _id: oid(input.branchId), active: true, pickupEnabled: true }, { session });
    ensure(branch, 422, 'REFERENCE_INVALID', 'La sucursal no está habilitada para retiro.');
    delivery = { method: 'pickup', branchId: branch._id, branchName: branch.name, fee: 0 };
  } else {
    const client = await ctx.db.collection('clients').findOne({ _id: ctx.user._id }, { session });
    const address = input.addressSource === 'account' ? client?.address : input.deliveryAddress;
    ensure(address, 422, 'VALIDATION_ERROR', 'Necesitas una dirección de entrega.');
    // La geolocalización se resuelve antes de la transacción y se reusa solo en esta petición.
    const addressKey = fingerprint(address);
    const location = ctx.locations?.get(addressKey) || await ctx.adapters.geocode(address);
    ctx.locations ??= new Map(); ctx.locations.set(addressKey, location);
    ensure(['commune', 'province', 'region'].every(key => normalized(location[key]) === normalized(address[key])), 422, 'VALIDATION_ERROR', 'La comuna, provincia y región no corresponden a la dirección.');
    const branches = await ctx.db.collection('branches').find({ active: true, deliveryEnabled: true }, { session }).toArray();
    const candidates = branches.map(branch => ({ branch, km: distance(location, branch) })).filter(v => v.km <= v.branch.deliveryRadiusKm).sort((a, b) => a.km - b.km);
    ensure(candidates.length, 422, 'OUTSIDE_DELIVERY_AREA', 'La dirección está fuera del radio de delivery de 3 km.');
    const { branch, km } = candidates[0];
    delivery = { method: 'delivery', branchId: branch._id, branchName: branch.name, addressSource: input.addressSource, address, distanceKm: Math.round(km * 1000) / 1000, covered: true, fee: 0 };
  }
  const subtotal = items.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  for (const line of items) {
    const level = await ctx.db.collection('inventoryLevels').findOne({ _id: `${delivery.branchId}:${line.productId}` }, { session });
    ensure(!level || level.quantity >= line.quantity, 409, 'OUT_OF_STOCK', 'La sucursal no dispone de las unidades solicitadas.');
  }
  const discount = items.reduce((sum, line) => sum + line.discount, 0);
  const amounts = { subtotal, discount, deliveryFee: 0, total: subtotal - discount, currency: 'CLP' };
  ensure(Object.values(amounts).filter(v => typeof v === 'number').every(Number.isSafeInteger), 422, 'VALIDATION_ERROR', 'El total excede el límite permitido.');
  return { items, delivery, amounts };
}
export function quoteFingerprint(quote) { return fingerprint({ items: quote.items, delivery: quote.delivery, amounts: quote.amounts }); }
export const nextNumber = (prefix, id = new ObjectId()) => `${prefix}-${id.toHexString().toUpperCase()}`;
