import { result } from '../lib/errors.js';
import { orderDTO,productDTO,destination } from '../lib/dto.js';
import { ownOrder } from '../domain/orders.js';
import { withPolicies } from '../access/policies.js';
import consultarCaja from '../cashier/consultar-caja.js';
import { z } from 'zod';
import { parse,id,oid } from '../lib/validation.js';
import { ensure } from '../lib/errors.js';
import { completeDelivery } from '../domain/complete-delivery.js';

async function screenOrder(ctx) {
  const order=await ctx.db.collection('orders').findOne({_id:oid(ctx.req.params.orderId)});
  const allowed=ctx.user.role==='administrator' || ctx.user.role==='dispatch' && order?.status==='payment_confirmed' || ctx.user.role==='client' && order?.clientId.equals(ctx.user._id);
  ensure(order && allowed,404,'RESOURCE_NOT_FOUND','El pedido no está disponible.');
  return order;
}

// Estas rutas entregan los datos que necesitan el catálogo, la caja y las pantallas de pedidos.
export const contextRoutes = withPolicies([
  ['C01','get','/catalog-context',async ctx => {
    const branches = await ctx.db.collection('branches').find({ active: true }).sort({ name: 1, _id: 1 }).toArray();
    const promotions = await ctx.db.collection('promotions').find({ active: true, startsAt: { $lte: new Date() }, endsAt: { $gt: new Date() } }).toArray();
    return result({ branches: branches.map(({ _id, slug, name, address, pickupEnabled, deliveryEnabled,latitude,longitude,deliveryRadiusKm }) => ({ id: _id.toHexString(), slug, name, address, pickupEnabled, deliveryEnabled,latitude,longitude,deliveryRadiusKm })), promotions: promotions.map(({ _id, name, productId, requiredUnits, chargedUnits, weekday }) => ({ id: _id.toHexString(), name, productId: productId.toHexString(), requiredUnits, chargedUnits, weekday })) });
  }],
  ['C02','get','/me/orders/:orderId',async ctx => result(orderDTO(await ownOrder(ctx, ctx.req.params.orderId)))],
  ['C11','get','/me/orders',async ctx => {
    const orders=await ctx.db.collection('orders').find({clientId:ctx.user._id}).sort({receivedAt:-1,_id:-1}).limit(10).toArray();
    return result(orders.map(orderDTO));
  }],
  ['C03','get','/me/cash-register',consultarCaja],
  ['C04','get','/screen/orders/:orderId',async ctx=>{
    const order=await screenOrder(ctx),dto=orderDTO(order);
    return result({...dto,delivery:{method:order.delivery.method,branchId:order.delivery.branchId.toHexString(),branchName:order.delivery.branchName,fee:order.delivery.fee,addressSummary:destination(order),distanceKm:order.delivery.distanceKm}});
  }],
  ['C06','get','/screen/orders/:orderId/payment',async ctx=>{
    const order=await screenOrder(ctx);
    const payment=await ctx.db.collection('payments').find({orderId:order._id}).sort({createdAt:-1,_id:-1}).limit(1).toArray();
    return result(payment[0]?{status:payment[0].status,provider:payment[0].provider}:null);
  }],
  ['C07','get','/products/lookup',async ctx=>{
    const query=parse(z.strictObject({ids:z.string().transform(value=>value.split(',')).pipe(z.array(id).min(1).max(100))}),ctx.req.query,'query');
    const products=await ctx.db.collection('products').find({_id:{$in:query.ids.map(oid)},visible:true}).toArray();
    return result(products.map(product=>productDTO(product)));
  }],
  ['C08','get','/kitchen-events',()=>{ensure(false,503,'PRIVATE_SYSTEMS_REQUIRED','La cola en vivo requiere iniciar los sistemas privados.');}],
  ['C10','put','/orders/:orderId/delivery-completion',completeDelivery],
  ['C09','get','/orders/:orderId/cancellation',async ctx=>{
    const order=await ctx.db.collection('orders').findOne({_id:oid(ctx.req.params.orderId)});
    ensure(order,404,'RESOURCE_NOT_FOUND','El pedido no está disponible.');
    return result({orderId:order._id.toHexString(),status:order.status,cancellation:order.cancellation?{reason:order.cancellation.reason,cancelledAt:order.cancellation.cancelledAt,refundRequested:Boolean(order.cancellation.refundRequested),refundProcessed:Boolean(order.cancellation.refundProcessed)}:null});
  }]
]);
