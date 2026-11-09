import { z } from 'zod';
import { DateTime } from 'luxon';
import { parse,id,date,period } from '../lib/validation.js';
import { SubsystemAdapter } from './subsystem-adapter.js';
import { Resolver } from './resolver.js';
import { inventoryLoader } from './inventory-loader.js';

export function screenResolvers(transport,authentication) {
  const inventory=new SubsystemAdapter('inventory',transport),orders=new SubsystemAdapter('orders',transport),payments=new SubsystemAdapter('payments',transport),dispatch=new SubsystemAdapter('dispatch',transport),reporting=new SubsystemAdapter('reporting',transport);
  const reportLimits=new Map();
  async function products(ids,context) {
    const unique=[...new Set(ids)];
    return unique.length ? (await inventory.get('/api/v1/products/lookup?'+new URLSearchParams({ids:unique.join(',')}),context)).data : [];
  }
  return {
    orderSummary:new Resolver({service:'C04',authentication,deadlineMs:1800,resolve:async(args,context)=>{
      const {orderId}=parse(z.strictObject({orderId:id}),args);
      const order=(await orders.get('/api/v1/screen/orders/'+orderId,context)).data;
      const request=context.requestContext;
      function selects(name,set=request.info?.fieldNodes[0]?.selectionSet) {
        return !set || set.selections.some(node=>node.kind==='FragmentSpread'?selects(name,request.info.fragments[node.name.value].selectionSet):node.kind==='InlineFragment'?selects(name,node.selectionSet):node.name.value===name);
      }
      const warning=(field,code,message)=>request.warnings.push({message,path:['orderSummary',field],extensions:{code,partial:true}});
      if(!request.loaders.has('inventory')) request.loaders.set('inventory',inventoryLoader(transport,context));
      // Consulta catálogo y pago en paralelo; si un servicio no responde, conserva los datos útiles del pedido.
      const [catalog,payment]=await Promise.all([
        (selects('items')?request.loaders.get('inventory').loadMany(order.items.map(line=>line.productId)):Promise.resolve(order.items.map(()=>null))).then(values=>{
          if(values.some(value=>value instanceof Error && ![502,503,504].includes(value.status))) throw values.find(value=>value instanceof Error);
          if(values.some(value=>value instanceof Error)) {warning('items','INVENTORY_UNAVAILABLE','Se muestran los productos registrados en el pedido.');return values.map(value=>value instanceof Error?null:value);}
          return values;
        }),
        (selects('payment')?payments.get(`/api/v1/screen/orders/${orderId}/payment`,{...context,deadlineMs:1000}):Promise.resolve({data:null})).then(response=>response.data).catch(error=>{
          if(![502,503,504].includes(error.status)) throw error;
          warning('payment','PAYMENT_UNAVAILABLE','El estado del pago está pendiente de comprobación.');return {status:'pending_confirmation',provider:'webpay',transactionDate:null};
        })
      ]);
      return {...order,items:order.items.map((line,index)=>({...line,name:catalog[index]?.name || line.name,imageUrl:catalog[index]?.image.url || null,description:catalog[index]?.description || null,category:catalog[index]?.category || 'sandwiches',tags:catalog[index]?.tags || []})),payment};
    }}),
    kitchenQueue:new Resolver({service:'S19',authentication,deadlineMs:1500,resolve:async(args,context)=>{
      const query=parse(z.strictObject({branchId:id.optional(),date:date.default(()=>DateTime.now().setZone('America/Santiago').toISODate()),limit:z.number().int().min(1).max(30),page:z.number().int().min(1).max(1000000).default(1)}),args);
      const queue=await dispatch.get('/api/v1/dispatch-orders?'+new URLSearchParams(Object.entries(query)),context);
      const details=await Promise.all(queue.data.map(row=>orders.get('/api/v1/screen/orders/'+row.orderId,context)));
      const catalog=await products(details.flatMap(response=>response.data.items.map(line=>line.productId)),context),tags=new Map(catalog.map(product=>[product.id,product.tags]));
      return {meta:queue.meta,data:queue.data.map((row,index)=>({...row,customerName:row.customer.name,elapsedMinutes:Math.max(0,Math.floor((Date.now()-Date.parse(row.receivedAt))/60000)),items:details[index].data.items.map(line=>({name:line.name,quantity:line.quantity,tags:tags.get(line.productId) || []}))}))};
    }}),
    salesReport:new Resolver({service:'S09',authentication,deadlineMs:1800,resolve:async(args,context)=>{
      const key=context.user._id.toHexString(),now=Date.now(),window=reportLimits.get(key);
      const limit=window?.until>now?window:{count:0,until:now+60000};
      if(reportLimits.size>=5000) for(const [entry,value] of reportLimits) if(value.until<=now) reportLimits.delete(entry);
      reportLimits.set(key,limit); limit.count++;
      if(limit.count>20) { const {ApiError}=await import('../lib/errors.js');throw new ApiError(429,'RATE_LIMITED','Espera un minuto antes de consultar más reportes.'); }
      const query=parse(z.strictObject({from:date,to:date,documentsPage:z.number().int().min(1).max(1000000).optional(),documentsLimit:z.number().int().min(1).max(1000).optional()}),args); period(query.from,query.to);
      const report=(await reporting.get('/api/v1/sales-reports?'+new URLSearchParams(query),context)).data;
      return report;
    }})
  };
}
