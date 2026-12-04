import { ObjectId } from 'mongodb';
import { DateTime } from 'luxon';
import { ApiError, ensure } from '../lib/errors.js';
import { oid } from '../lib/validation.js';
import { fingerprint } from '../lib/idempotency.js';
import { requireRoles } from '../lib/security.js';
import { deliveryLocation, branchDistance } from './locations.js';

export async function ownOrder(ctx, orderId, session) {
  const order = await ctx.db.collection('orders').findOne({ _id: oid(orderId) }, { session });
  ensure(order && (order.clientId.equals(ctx.user._id) || ctx.user.role === 'administrator'), 404, 'RESOURCE_NOT_FOUND', 'El pedido no está disponible.');
  return order;
}
export async function calculateQuote(ctx, input, session) {
  requireRoles(ctx, ['client']);
  const items = [];
  // Usa los precios del catálogo y aplica solamente las promociones vigentes.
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
    const location = ctx.locations?.get(addressKey) || await deliveryLocation(ctx,address,session);
    ctx.locations ??= new Map(); ctx.locations.set(addressKey, location);
    const branches = await ctx.db.collection('branches').find({ active: true, deliveryEnabled: true,...(input.branchId?{_id:oid(input.branchId)}:{}) }, { session }).toArray();
    ensure(!input.branchId || branches.length,422,'REFERENCE_INVALID','La sucursal seleccionada no está habilitada para delivery.');
    // Filtra los locales con cobertura y selecciona el más cercano entre los disponibles.
    const candidates = branches.map(branch => branchDistance(location,branch)).filter(value=>value.km<=value.radiusKm+1e-9).sort((a,b)=>a.km-b.km);
    ensure(candidates.length, 422, 'OUTSIDE_DELIVERY_AREA', 'La dirección está fuera del radio de delivery de 3 km.');
    const { branch, km } = candidates[0];
    const officialAddress=location.basis==='geoapify'?{...address,coordinates:{latitude:location.latitude,longitude:location.longitude,source:'geoapify',confirmed:true},validationLabel:location.label}:address;
    delivery = { method: 'delivery', branchId: branch._id, branchName: branch.name, addressSource: input.addressSource, address:officialAddress, distanceKm: Math.round(km * 1000) / 1000, covered: true, fee: 0, ...(['customer_coordinates','geoapify'].includes(location.basis)?{locationBasis:location.basis,coordinates:{latitude:location.latitude,longitude:location.longitude}}:{}) };
  }
  const subtotal = items.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  // Revisa las unidades disponibles en la sucursal antes de confirmar los montos.
  if(ctx.dependencies?.checkStock) {
    const checked=await ctx.dependencies.checkStock({items,branchId:delivery.branchId,ticket:session?.ticket});
    ensure(checked.items?.length===items.length && checked.items.every((line,index)=>line.product_id===items[index].productId.toHexString()),409,'OUT_OF_STOCK','No se pudo confirmar el stock de la sucursal seleccionada.');
    const shortageIndex=checked.items.findIndex(line=>!line.available);
    if(shortageIndex>=0) {
      const line=items[shortageIndex],checkedLine=checked.items[shortageIndex],available=Math.max(0,Number(checkedLine.available_quantity)||0),branchName=delivery.branchName || 'la sucursal seleccionada';
      throw new ApiError(409,'OUT_OF_STOCK',`En ${branchName} quedan ${available} ${available===1?'unidad':'unidades'} de “${line.name}”. Reduce la cantidad para continuar.`);
    }
    ensure(checked.items.every((line,index)=>line.unit_price===items[index].unitPrice),409,'QUOTE_CHANGED','Los precios cambiaron; vuelve a cotizar.');
  } else for (const line of items) {
    const level = await ctx.db.collection('inventoryLevels').findOne({ _id: `${delivery.branchId}:${line.productId}` }, { session });
    if(!level || level.quantity < line.quantity) {
      const available=Math.max(0,level?.quantity || 0),branchName=delivery.branchName || 'la sucursal seleccionada';
      throw new ApiError(409,'OUT_OF_STOCK',`En ${branchName} quedan ${available} ${available===1?'unidad':'unidades'} de “${line.name}”. Reduce la cantidad para continuar.`);
    }
  }
  const discount = items.reduce((sum, line) => sum + line.discount, 0);
  const amounts = { subtotal, discount, deliveryFee: 0, total: subtotal - discount, currency: 'CLP' };
  ensure(Object.values(amounts).filter(v => typeof v === 'number').every(Number.isSafeInteger), 422, 'VALIDATION_ERROR', 'El total excede el límite permitido.');
  return { items, delivery, amounts };
}
export function quoteFingerprint(quote) { return fingerprint({ items: quote.items, delivery: quote.delivery, amounts: quote.amounts }); }
export const nextNumber = (prefix, id = new ObjectId()) => `${prefix}-${id.toHexString().toUpperCase()}`;
