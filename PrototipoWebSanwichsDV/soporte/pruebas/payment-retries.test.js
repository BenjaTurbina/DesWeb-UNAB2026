// Comprueba los reintentos de pago para evitar repetir cobros o reutilizar intentos cerrados.
import test,{before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {ObjectId} from 'mongodb';
import request from 'supertest';
import {connectDatabase,createIndexes} from '../../backend/db.js';
import {createApp} from '../../backend/app.js';
import {seed,stableId} from '../../scripts/seed.js';
import {config} from '../../backend/config.js';
import {ApiError} from '../../backend/lib/errors.js';
import {hashPassword,hash} from '../../backend/lib/security.js';
import {encrypt} from '../../backend/lib/encryption.js';
import confirmarPago from '../../backend/services/interno/s13-confirmar-pago.js';
import {inspectAttempt,withPaymentLease} from '../../backend/domain/payment-attempts.js';
const database=`sandwichdv_payment_retry_test_${randomUUID().replaceAll('-','')}`,password='Retry-Only-Test-2026!';
let db,client,app,agent,csrf,user,order,states=new Map(),starts,checks,verifyHook,previousKey;
const adapters={paymentConfigured:()=>true,
  startPayment:async payment=>{starts++;const token=randomUUID();states.set(payment._id.toHexString(),{token,status:'INITIALIZED'});return {provider:'webpay_integration',reference:payment._id.toHexString(),redirectUrl:config.origin+'/integrations/webpay/'+payment._id,encryptedProviderToken:encrypt(token),providerTokenHash:hash(token),gatewayUrl:'https://webpay3gint.transbank.cl/webpayserver/initTransaction',gatewayExpiresAt:new Date(Date.now()+300000)};},
  verifyPayment:async(payment,input)=>{checks.push(input.readOnly===true);if(verifyHook)await verifyHook();const state=states.get(payment._id.toHexString());if(state.error)throw new ApiError(503,'PAYMENT_VERIFICATION_PENDING','Proveedor no disponible');if(state.confirmTimeout && !input.readOnly)throw new ApiError(503,'PAYMENT_VERIFICATION_PENDING','Resultado de confirmación incierto');if(!input.readOnly && payment.active!==false && state.status==='INITIALIZED')state.status='AUTHORIZED';return {reference:payment.providerReference,amount:payment.amount,currency:'CLP',providerStatus:state.status,status:state.status==='AUTHORIZED'?'approved':state.status==='FAILED'?'declined':'pending'};}
};
before(async()=>{
  previousKey=process.env.INTEGRATION_ENCRYPTION_KEY;process.env.INTEGRATION_ENCRYPTION_KEY=randomBytes(32).toString('hex');
  ({db,client}=await connectDatabase(database));await createIndexes(db);await seed(db);
  const passwordHash=await hashPassword(password);user={_id:new ObjectId(),role:'client',name:'Prueba de reintentos',email:'retries@example.test',passwordHash,active:true,emailVerified:true,activationStatus:'ready'};
  const cashier={...user,_id:new ObjectId(),role:'cashier',email:'retry-cashier@example.test'};await db.collection('users').insertMany([user,cashier]);
  await db.collection('cashRegisters').insertOne({_id:new ObjectId(),cashierId:cashier._id,active:true});
  await db.collection('clients').insertOne({_id:user._id,run:'11111111-1',phone:'+56912345678',address:{street:'Calle 123',commune:'Recoleta',province:'Santiago',region:'Metropolitana'}});
  app=createApp({db,client,adapters,rateLimits:false});agent=request.agent(app);
  const session=(await agent.get('/api/v1/session')).body.data;
  const login=await agent.post('/api/v1/session').set('Origin',config.origin).set('X-CSRF-Token',session.csrfToken).send({email:user.email,password}).expect(200);csrf=login.body.data.csrfToken;
});
beforeEach(async()=>{
  for(const name of ['orders','payments','paymentEvents','sales','idempotency','integrationOutbox'])await db.collection(name).deleteMany({});
  starts=0;checks=[];verifyHook=null;states.clear();
  order={_id:new ObjectId(),clientId:user._id,number:'PED-RETRY',status:'pending_payment',amounts:{subtotal:6500,discount:0,total:6500,currency:'CLP'},items:[{productId:stableId('html:3'),name:'Producto',quantity:1,unitPrice:6500,lineTotal:6500,discount:0}],contact:{name:user.name,email:user.email},delivery:{method:'pickup',branchId:stableId('branch:recoleta'),branchName:'Recoleta',fee:0},receivedAt:new Date(),paymentExpiresAt:new Date(Date.now()+900000)};
  await db.collection('orders').insertOne(order);
});
after(async()=>{if(db && /^sandwichdv_payment_retry_test_[a-f\d]{32}$/.test(db.databaseName))await db.dropDatabase();await client?.close();if(previousKey===undefined)delete process.env.INTEGRATION_ENCRYPTION_KEY;else process.env.INTEGRATION_ENCRYPTION_KEY=previousKey;});
const start=key=>agent.post('/api/v1/payments').set('Origin',config.origin).set('X-CSRF-Token',csrf).set('Idempotency-Key',key).send({orderId:order._id.toHexString(),paymentMethod:'webpay'});
const first=async()=>{const key=randomUUID(),response=await start(key).expect(201);return {key,id:response.body.data.payment.id,token:states.get(response.body.data.payment.id).token};};
const ctx=()=>({db,client,adapters,user});
const confirm=id=>confirmarPago({...ctx(),req:{params:{paymentId:id},body:{providerEventId:'test:'+id,providerToken:states.get(id).token}}});

test('Pago: repetir solicitud sin abrir Webpay conserva intento y token',async()=>{
  const {key,id}=await first();const repeated=await start(key).expect(200);assert.equal(repeated.body.data.payment.id,id);assert.equal(starts,1);assert.ok(checks.every(Boolean));
});
test('Pago: reintentar enlace abierto sin autorización cierra intento y exige una clave nueva',async()=>{
  const {key,id}=await first();await agent.get('/integrations/webpay/'+id).expect(200);
  const closed=await start(key).expect(409);assert.equal(closed.body.error.code,'PAYMENT_ATTEMPT_CLOSED');
  assert.equal((await db.collection('payments').findOne({_id:new ObjectId(id)})).active,false);
  const retry=await start(randomUUID()).expect(201);assert.notEqual(retry.body.data.payment.id,id);assert.equal(starts,2);assert.equal(await db.collection('payments').countDocuments({active:true}),1);assert.equal(await db.collection('sales').countDocuments(),0);assert.ok(checks.every(Boolean));
});
test('Pago: fallo confirmado permite otro token para el mismo pedido sin reutilizar respuesta antigua',async()=>{
  const {key,id}=await first();states.get(id).status='FAILED';const old=await start(key).expect(409);assert.equal(old.body.error.code,'PAYMENT_ATTEMPT_CLOSED');
  const retry=await start(randomUUID()).expect(201);assert.notEqual(retry.body.data.payment.id,id);assert.equal(await db.collection('sales').countDocuments(),0);
});
test('Pago: retorno TBK_TOKEN interrumpido se consulta sin confirmar ni cobrar',async()=>{
  const {key,id,token}=await first();const aborted=await request(app).post('/integrations/webpay/return').type('form').send({TBK_TOKEN:token,TBK_ORDEN_COMPRA:id,TBK_ID_SESION:id}).expect(200);
  assert.match(aborted.text,/interrumpido/);assert.ok(checks.every(Boolean));assert.equal(await db.collection('sales').countDocuments(),0);await start(key).expect(409);await start(randomUUID()).expect(201);
});
test('Pago: token vencido no vuelve a exponerse en el formulario y se reemplaza tras comprobación',async()=>{
  const {key,id,token}=await first();await db.collection('payments').updateOne({_id:new ObjectId(id)},{$set:{gatewayExpiresAt:new Date(0)}});
  const page=await agent.get('/integrations/webpay/'+id).expect(200);assert.ok(!page.text.includes(token));assert.match(page.text,/venció/);await start(key).expect(409);await start(randomUUID()).expect(201);
});
test('Pago: caída del proveedor o resultado desconocido nunca habilitan un segundo intento',async()=>{
  const {key,id}=await first();await agent.get('/integrations/webpay/'+id).expect(200);states.get(id).error=true;
  await start(key).expect(503);assert.equal(starts,1);assert.equal((await db.collection('payments').findOne({_id:new ObjectId(id)})).active,true);
  states.get(id).error=false;states.get(id).status='UNKNOWN';const pending=await start(key).expect(202);assert.equal(pending.body.data.action,null);assert.equal(starts,1);
});
test('Pago: autorización existente se registra antes de cualquier reintento',async()=>{
  const {key,id}=await first();states.get(id).status='AUTHORIZED';const response=await start(key).expect(200);
  assert.equal(response.body.data.payment.status,'approved');assert.equal(response.body.data.action,null);assert.equal(starts,1);assert.equal(await db.collection('sales').countDocuments(),1);assert.equal((await db.collection('orders').findOne({_id:order._id})).status,'payment_confirmed');
  await start(randomUUID()).expect(409);assert.equal(starts,1);
});
test('Pago: callback de un intento reemplazado no autoriza ni reactiva el token anterior',async()=>{
  const {key,id}=await first();await agent.get('/integrations/webpay/'+id).expect(200);await start(key).expect(409);await start(randomUUID()).expect(201);
  const old=await confirm(id);assert.equal(old.data.payment.status,'declined');assert.equal(await db.collection('sales').countDocuments(),0);assert.equal(await db.collection('payments').countDocuments({active:true}),1);
});
test('Pago: comprobación y confirmación simultáneas se excluyen mediante reserva persistente',async()=>{
  const {key,id}=await first();let release,entered;const inside=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);
  verifyHook=async()=>{entered();await gate;};const confirming=confirm(id);await inside;
  const blocked=await start(key).expect(409);assert.equal(blocked.body.error.code,'PAYMENT_CHECK_PENDING');release();await confirming;assert.equal(starts,1);assert.equal(await db.collection('sales').countDocuments(),1);
});
test('Pago: una reserva vencida puede recuperarse y una confirmación conserva su exclusión',async()=>{
  const {id}=await first();await db.collection('payments').updateOne({_id:new ObjectId(id)},{$set:{processingLease:'old',processingUntil:new Date(0)}});
  await withPaymentLease(ctx(),new ObjectId(id),async()=>{await assert.rejects(inspectAttempt(ctx(),new ObjectId(id)),{code:'PAYMENT_CHECK_PENDING'});});
  assert.equal((await db.collection('payments').findOne({_id:new ObjectId(id)})).processingLease,undefined);
});

test('Pago: confirmación sin respuesta bloquea nuevos tokens incluso si la consulta aún dice inicializado',async()=>{
  const {key,id}=await first();await agent.get('/integrations/webpay/'+id).expect(200);states.get(id).confirmTimeout=true;
  await assert.rejects(confirm(id),{code:'PAYMENT_VERIFICATION_PENDING'});
  const payment=await db.collection('payments').findOne({_id:new ObjectId(id)});assert.ok(payment.confirmationRequestedAt);assert.equal(payment.verificationPending,true);
  const old=await start(key).expect(200);assert.equal(old.body.data.action,null);const fresh=await start(randomUUID()).expect(202);assert.equal(fresh.body.data.action,null);
  await confirm(id);assert.equal(starts,1);assert.equal(await db.collection('sales').countDocuments(),0);assert.equal((await db.collection('payments').findOne({_id:new ObjectId(id)})).active,true);
});
