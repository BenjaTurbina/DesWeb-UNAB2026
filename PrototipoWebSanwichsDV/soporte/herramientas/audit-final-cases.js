// Reproduce casos de inventario y pagos usando una base temporal y proveedores simulados.
// Informa el comportamiento observado para poder comprobarlo después de una corrección.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {ObjectId} from 'mongodb';
import {connectDatabase} from '../../backend/db.js';
import {seed,stableId} from '../../scripts/seed.js';
import cotizarPedido from '../../backend/services/cliente/s06-cotizar-pedido.js';
import registrarPedido from '../../backend/services/cliente/s07-registrar-pedido.js';
import iniciarPago from '../../backend/services/cliente/s08-iniciar-pago.js';
import {expireOrders} from '../../backend/systems/worker.js';
import {ApiError} from '../../backend/lib/errors.js';
import {recoverPaymentStarts} from '../../backend/domain/payment-start.js';

// Solo se usa para cifrar respuestas de los proveedores simulados de esta ejecución.
process.env.INTEGRATION_ENCRYPTION_KEY=randomBytes(32).toString('hex');
const database='sandwichdv_test_finalaudit_'+randomUUID().replaceAll('-','');
const {db,client}=await connectDatabase(database);
const result={scope:'Base temporal, proveedores dobles, sin compras ni correos reales.'};
try {
  await seed(db);
  const user={_id:new ObjectId(),name:'Cliente de auditoría',email:'audit@example.test',role:'client',active:true,emailVerified:true,activationStatus:'ready'};
  await db.collection('users').insertOne(user);
  await db.collection('clients').insertOne({_id:user._id,run:'11111111-1',phone:'+56912345678',address:{street:'Calle de Prueba 123',commune:'Recoleta',province:'Santiago',region:'Metropolitana'}});
  const productId=stableId('html:3'),branchId=stableId('branch:recoleta');
  const ctx={db,client,user,req:{body:{items:[{productId:productId.toHexString(),quantity:99}],deliveryMethod:'pickup',branchId:branchId.toHexString()},get:()=>undefined}};
  const quote=await cotizarPedido(ctx);
  const key=randomUUID();
  const created=await registrarPedido({...ctx,req:{body:{quoteId:quote.data.quoteId},get:name=>name==='Idempotency-Key'?key:undefined}});
  const orderId=new ObjectId(created.data.order.id);
  const reservation=await db.collection('stockReservations').findOne({orderId});
  assert.equal(created.status,201);assert.equal(reservation.tracked.length,0);
  await db.collection('inventoryLevels').insertOne({_id:`${branchId}:${productId}`,quantity:0,reserved:0});
  let configuredError;
  try {await cotizarPedido({...ctx,req:{body:{...ctx.req.body,items:[{productId:productId.toHexString(),quantity:1}]}}});}catch(error){configuredError=error.code;}
  assert.equal(configuredError,'OUT_OF_STOCK');
  result.unconfiguredStock={quantityAccepted:99,quoteStatus:quote.status,orderStatus:created.status,trackedReservationLines:reservation.tracked.length,afterConfiguringZeroStock:configuredError};

  let starts=0,firstError,unavailable=true;
  const paymentCtx={...ctx,adapters:{paymentConfigured:()=>true,paymentStartRecovery:()=> 'idempotent',startPayment:async payment=>{starts++;if(unavailable)throw new ApiError(503,'SIMULATED_START_UNAVAILABLE','Proveedor de prueba no disponible.');return {provider:'test',reference:payment._id.toHexString(),redirectUrl:'https://example.test/pay'};}}};
  const paymentKey=randomUUID();
  function paymentRequest(){return {body:{orderId:orderId.toHexString(),paymentMethod:'webpay'},get:name=>name==='Idempotency-Key'?paymentKey:undefined};}
  try {await iniciarPago({...paymentCtx,req:paymentRequest()});}catch(error){firstError=error.status;}
  assert.equal(firstError,503);
  unavailable=false;
  const before=await db.collection('payments').findOne({orderId});
  const waiting=await iniciarPago({...paymentCtx,req:paymentRequest()});
  assert.equal(waiting.status,202);assert.equal(waiting.data.action,null);assert.equal(starts,1);
  await db.collection('payments').updateOne({_id:before._id},{$set:{startRetryAt:new Date(0)}});
  await recoverPaymentStarts(paymentCtx);
  const recovered=await iniciarPago({...paymentCtx,req:paymentRequest()});
  const payment=await db.collection('payments').findOne({orderId});
  assert.equal(starts,2);assert.equal(payment.provider,'test');assert.equal(payment.verificationPending,false);
  assert.equal(recovered.status,200);assert.ok(recovered.data.action);assert.ok(payment._id.equals(before._id));
  assert.equal(await db.collection('payments').countDocuments({orderId}),1);
  const expiredOrderId=new ObjectId(),expiredPaymentId=new ObjectId();
  await db.collection('orders').insertOne({...await db.collection('orders').findOne({_id:orderId}),_id:expiredOrderId,number:'AUDIT-EXPIRED',paymentExpiresAt:new Date(0)});
  await db.collection('payments').insertOne({_id:expiredPaymentId,orderId:expiredOrderId,clientId:user._id,provider:'configured_adapter',status:'pending',active:true,verificationPending:true,startState:'uncertain',startRecoveryMode:'manual'});
  await expireOrders({...ctx,system:'orders'});
  await recoverPaymentStarts(paymentCtx);
  const afterOrder=await db.collection('orders').findOne({_id:expiredOrderId}),afterPayment=await db.collection('payments').findOne({_id:expiredPaymentId});
  assert.equal(afterOrder.status,'cancelled');assert.equal(afterPayment.active,false);assert.equal(starts,2);
  result.paymentStartOutage={firstStatus:firstError,providerRecoveredBeforeRetry:true,waitingStatus:waiting.status,recoveredStatus:recovered.status,continuationAvailable:Boolean(recovered.data.action),samePayment:payment._id.equals(before._id),providerCalls:starts,verificationPending:payment.verificationPending,orderAfterExpiry:afterOrder.status,paymentActiveAfterOrderExpiry:afterPayment.active};
  await fs.writeFile('.local/auditoria-final-backend-probes.json',JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result));
}finally{
  assert.match(db.databaseName,/^sandwichdv_test_finalaudit_[a-f0-9]{32}$/);
  await db.dropDatabase();await client.close();
}
