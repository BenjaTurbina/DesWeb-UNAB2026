// Comprueba las consultas que reúnen los datos de varios servicios para las pantallas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { inventoryLoader } from '../../backend/gateway/inventory-loader.js';
import { screenResolvers } from '../../backend/gateway/screen-resolvers.js';
import { Schema } from '../../backend/gateway/schema.js';
import { ApiError } from '../../backend/lib/errors.js';
const productId=new ObjectId().toHexString(),orderId=new ObjectId().toHexString();
test('M8: DataLoader agrupa IDs, conserva orden y aísla la caché por petición',async()=>{
  let calls=0;const transport={request:async()=>{calls++;return Response.json({data:[{id:productId,name:'Actual'}]});}};
  const context={req:{get:()=>undefined},user:null};
  const loader=inventoryLoader(transport,context),missing=new ObjectId().toHexString();
  const result=await loader.loadMany([productId,missing,productId]);assert.equal(calls,1);assert.equal(result[1],null);assert.equal(result[0],result[2]);
  await loader.load(productId);assert.equal(calls,1);await inventoryLoader(transport,context).load(productId);assert.equal(calls,2);
});
test('M8: inventario y pagos caídos conservan snapshot e importes con advertencias independientes',async()=>{
  const transport={request:async(target)=>{if(target!=='orders') throw new ApiError(503,'PRIVATE_SERVICE_UNAVAILABLE','Dependencia caída.');return Response.json({data:{id:orderId,status:'pending_payment',items:[{productId,name:'Nombre congelado',quantity:2,unitPrice:1000,lineTotal:2000}],totals:{total:2000}}});}};
  const auth={apply:async context=>{context.user={_id:new ObjectId(),role:'client',active:true,emailVerified:true,activationStatus:'ready'};}};
  const context={req:{cookies:{},get:()=>undefined},warnings:[],loaders:new Map()};
  const result=await screenResolvers(transport,auth).orderSummary.execute({orderId},context);
  assert.equal(result.items[0].name,'Nombre congelado');assert.equal(result.items[0].imageUrl,null);assert.equal(result.totals.total,2000);assert.equal(result.payment.status,'pending_confirmation');assert.equal(context.warnings.length,2);
});
test('M8: errores de propiedad no se convierten en degradación ni se consulta inventario',async()=>{
  let calls=0;const transport={request:async target=>{calls++;assert.equal(target,'orders');return Response.json({error:{code:'RESOURCE_NOT_FOUND',message:'No disponible.'}},{status:404});}};
  const auth={apply:async context=>{context.user={_id:new ObjectId(),role:'client',active:true,emailVerified:true,activationStatus:'ready'};}};
  await assert.rejects(screenResolvers(transport,auth).orderSummary.execute({orderId},{req:{get:()=>undefined},warnings:[],loaders:new Map()}),error=>error.extensions.status===404);assert.equal(calls,1);
});
test('M8: costo por listas y resolvers se controla antes de ejecutar campos',()=>{
  const schema=new Schema();assert.ok(schema.prepare('{orderSummary(orderId:"'+orderId+'"){id items{name imageUrl} payment{status}}}'));
  const aliases=Array.from({length:8},(_,index)=>`a${index}:orderSummary(orderId:"${orderId}"){items{name quantity lineTotal}}`).join(' ');
  assert.throws(()=>schema.prepare('{'+aliases+'}'),{code:'GRAPHQL_COST_LIMIT'});
  assert.throws(()=>schema.prepare('{orderSummary(orderId:"'+orderId+'"){items{passwordHash}}}'));
});

test('M9: salesReport usa solo reporting y conserva el nombre histórico del producto',async()=>{
  const calls=[];
  const transport={request:async target=>{calls.push(target);assert.equal(target,'reporting');return Response.json({data:{bestSeller:{productId,name:'Nombre histórico',quantity:2},summary:{collectedTotal:13000}}});}};
  const authentication={apply:async context=>{context.user={_id:new ObjectId(),role:'owner',active:true,emailVerified:true,activationStatus:'ready'};}};
  const result=await screenResolvers(transport,authentication).salesReport.execute({from:'2026-11-07',to:'2026-11-07'},{req:{get:()=>undefined},warnings:[],loaders:new Map()});
  assert.equal(result.bestSeller.name,'Nombre histórico');assert.deepEqual(calls,['reporting']);
});
