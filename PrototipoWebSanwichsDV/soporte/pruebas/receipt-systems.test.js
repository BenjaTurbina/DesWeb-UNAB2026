// Comprueba el proceso de boletas entre servicios usando datos y entregas de prueba.
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {ObjectId} from 'mongodb';
import {connectDatabase} from '../../backend/db.js';
import {seed,stableId} from '../../scripts/seed.js';
import {hashPassword} from '../../backend/lib/security.js';
import {startCluster} from '../../backend/systems/cluster.js';
import {root} from '../../backend/config.js';
import {createTransport} from '../../backend/systems/transport.js';
import {systemUrls} from '../../backend/systems/registry.js';
import {closePrivateConnections} from '../../backend/integration/private-http.js';
const database=`sandwichdv_systems_test_${randomUUID().replaceAll('-','')}`,origin='http://127.0.0.1:4500',paymentToken='receipt-private-test-payment-token-12345';
let db,client,cluster,identities={},receipt,orderId;
async function call(pathname,{method='GET',cookie,csrf,body,key}={}) {
 const response=await fetch(origin+pathname,{method,headers:{Origin:origin,...(cookie?{Cookie:cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{}),...(body?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{})},...(body?{body:JSON.stringify(body)}:{})});
 return {status:response.status,body:await response.json(),cookie:response.headers.getSetCookie()[0]?.split(';')[0]};
}
before(async()=>{
 ({db,client}=await connectDatabase(database));await seed(db);const password='Only-Receipt-System-Test!',passwordHash=await hashPassword(password);
 for(const role of ['client','cashier','administrator','owner','dispatch','client_other']) {
  const user={_id:new ObjectId(),role:role.split('_')[0],name:'Prueba '+role,email:role+'@example.test',passwordHash,active:true,emailVerified:true,activationStatus:'ready'};await db.collection('users').insertOne(user);
  if(role==='client')await db.collection('clients').insertOne({_id:user._id,run:'11111111-1',phone:'+56912345678',address:{street:'Calle 123',commune:'Recoleta',province:'Santiago',region:'Metropolitana'}});
  if(role==='cashier')await db.collection('cashRegisters').insertOne({_id:new ObjectId(),cashierId:user._id,name:'Caja de prueba',active:true});
 }
 cluster=await startCluster({processFile:path.join(root,'soporte/pruebas/fixtures/system-process.js'),env:{PORT:'4500',APP_ORIGIN:origin,SYSTEM_PORT_BASE:'4400',MONGODB_DATABASE:database,TEST_RECEIPT_LOCAL:'true',PAYMENT_SERVICE_TOKEN:paymentToken}});
 for(const role of ['client','cashier','administrator','owner','dispatch','client_other']) {
  const guest=await call('/api/v1/session'),login=await call('/api/v1/session',{method:'POST',cookie:guest.cookie,csrf:guest.body.data.csrfToken,body:{email:role+'@example.test',password}});assert.equal(login.status,200);identities[role]={cookie:login.cookie,csrf:login.body.data.csrfToken};
 }
});
after(async()=>{closePrivateConnections();await cluster?.stop();if(db && /^sandwichdv_systems_test_[a-f\d]{32}$/.test(db.databaseName))await db.dropDatabase();await client?.close();});
const waitFor=async check=>{for(let n=0;n<100;n++){if(await check())return;await new Promise(resolve=>setTimeout(resolve,200));}assert.fail('La emisión automática no terminó dentro del plazo');};

test('Boletas: pago aprobado emite y publica el comprobante entre servicios privados sin API de emisión',async()=>{
 const customer=identities.client;
 const quote=await call('/api/v1/order-quotes',{...customer,method:'POST',body:{items:[{productId:stableId('html:3').toHexString(),quantity:1}],deliveryMethod:'pickup',branchId:stableId('branch:recoleta').toHexString()}});assert.equal(quote.status,200,JSON.stringify(quote.body));
 const order=await call('/api/v1/orders',{...customer,method:'POST',key:randomUUID(),body:{quoteId:quote.body.data.quoteId}});assert.equal(order.status,201);orderId=order.body.data.order.id;
 const payment=await call('/api/v1/payments',{...customer,method:'POST',key:randomUUID(),body:{orderId,paymentMethod:'webpay'}});assert.equal(payment.status,201);
 const transport=createTransport({actor:'payments',keys:{},urls:systemUrls(4400)});
 const response=await transport.request('payments',`/api/v1/payments/${payment.body.data.payment.id}/confirmation`,{method:'POST',raw:true,headers:{'Content-Type':'application/json',Authorization:'Bearer '+paymentToken},body:JSON.stringify({providerEventId:'receipt-system-test',providerToken:'fake-provider-token'})});assert.equal(response.status,201,await response.text());
 await waitFor(async()=>{receipt=await db.collection('receipts').findOne({orderId:new ObjectId(orderId)});return Boolean(receipt && await db.collection('reportingReceipts').findOne({_id:receipt._id.toHexString()}));});
 assert.equal(receipt.provider,'local_test');assert.equal(await db.collection('receipts').countDocuments(),1);
 const page=await fetch(origin+receipt.documentUrl,{headers:{Cookie:customer.cookie}});assert.equal(page.status,200,await page.clone().text());assert.ok((await page.text()).includes('SIN VALIDEZ TRIBUTARIA'));
 const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago'}).format(new Date());
 const cash=await call('/api/v1/me/cash-register?date='+date,identities.cashier);assert.equal(cash.status,200);assert.equal(cash.body.data.summary.issuedReceiptsCount,1);assert.equal(cash.body.data.sales[0].receipt.documentUrl,receipt.documentUrl);
 const report=await call('/api/v1/sales-reports?from='+date+'&to='+date,identities.administrator);assert.equal(report.status,200);assert.equal(report.body.data.documents[0].id,receipt._id.toHexString());
 const requested=await call('/api/v1/sales/'+receipt.saleId+'/receipt',{...identities.cashier,method:'POST',body:{},key:randomUUID()});assert.equal(requested.status,200);assert.equal(requested.body.data.receipt.id,receipt._id.toHexString());assert.equal(await db.collection('receipts').countDocuments(),1);
});
test('Boletas: documento privado aplica permisos de cliente, caja y gerencia en el gateway',async()=>{
 assert.ok(receipt);for(const role of ['cashier','administrator','owner'])assert.equal((await fetch(origin+receipt.documentUrl,{headers:{Cookie:identities[role].cookie}})).status,200);
 assert.equal((await fetch(origin+receipt.documentUrl)).status,401);assert.equal((await fetch(origin+receipt.documentUrl,{headers:{Cookie:identities.client_other.cookie}})).status,404);assert.equal((await fetch(origin+receipt.documentUrl,{headers:{Cookie:identities.dispatch.cookie}})).status,403);
});
test('Boletas: reiniciar facturación conserva el documento sin duplicar ni enviar correos reales',async()=>{
 await cluster.restart('billing');const page=await fetch(origin+receipt.documentUrl,{headers:{Cookie:identities.client.cookie}});assert.equal(page.status,200);assert.equal(await db.collection('receipts').countDocuments(),1);
 await waitFor(async()=>(await db.collection('jobs').findOne({type:'send_receipt',resourceId:receipt.saleId}))?.status==='waiting_configuration');
 assert.equal((await db.collection('receipts').findOne({_id:receipt._id})).emailStatus,'queued');
});
