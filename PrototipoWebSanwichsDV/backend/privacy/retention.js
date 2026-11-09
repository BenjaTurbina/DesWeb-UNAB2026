import { transaction } from '../db.js';
import { retentionPolicy } from './policy.js';

// Elimina el detalle del domicilio cuando vence su plazo de conservación y mantiene la comuna.
export async function purgeClosedOrderAddresses(ctx,now=new Date()) {
  const before=new Date(now.getTime()-retentionPolicy.addressAfterClosureDays*86400000);
  const eligible={$or:[{'delivery.deliveredAt':{$lte:before}},{'cancellation.cancelledAt':{$lte:before}}],'delivery.method':'delivery','privacy.addressPurgedAt':{$exists:false}};
  const records=await ctx.db.collection('orders').find(eligible).limit(100).toArray();let changed=0;
  for(const record of records) await transaction(ctx,async session=>{
    const order=await ctx.db.collection('orders').findOne({$and:[{_id:record._id},eligible]},{session});
    if(!order) return;
    const commune=order.delivery.address?.commune;
    const result=await ctx.db.collection('orders').updateOne({_id:order._id,'privacy.addressPurgedAt':{$exists:false}},{$set:{'delivery.address':commune?{commune}:{},'privacy.addressPurgedAt':now},$unset:{'delivery.coordinates':'','delivery.latitude':'','delivery.longitude':''}},{session});
    changed+=result.modifiedCount;
  });
  return {addressesPurged:changed};
}
