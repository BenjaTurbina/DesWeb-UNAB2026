// Comprueba la generación, consulta y envío simulado de los comprobantes.
import test,{before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ObjectId} from 'mongodb';
import request from 'supertest';
import {connectDatabase,createIndexes} from '../../backend/db.js';
import {createApp} from '../../backend/app.js';
import {config} from '../../backend/config.js';
import {hashPassword} from '../../backend/lib/security.js';
import {workJob,consumeEvent} from '../../backend/systems/worker.js';
import {receiptHtml,receiptText,disclaimer} from '../../backend/billing/test-receipts.js';
const database=`sandwichdv_receipts_test_${randomUUID().replaceAll('-','')}`,password='Receipt-Only-Test-2026!';
const settings={RECEIPT_PROVIDER:'local_test',RECEIPT_EMAIL_DELIVERY_ENABLED:'false',INTEGRATION_DELIVERY_ENABLED:'false',EMAIL_PROVIDER:'disabled'};
let db,client,app,accounts={},sale,order,ctx,sent,previous;
before(async()=>{
 previous=Object.fromEntries(Object.keys(settings).map(key=>[key,process.env[key]]));Object.assign(process.env,settings);
 ({db,client}=await connectDatabase(database));await createIndexes(db);app=createApp({db,client,rateLimits:false});
 const passwordHash=await hashPassword(password);
 for(const role of ['client','cashier','administrator','owner','dispatch','client_other','cashier_other']) {
  const user={_id:new ObjectId(),name:'Prueba '+role,email:role+'@example.test',role:role.split('_')[0],passwordHash,active:true,emailVerified:true,activationStatus:'ready'};
  await db.collection('users').insertOne(user);const agent=request.agent(app),session=(await agent.get('/api/v1/session')).body.data;
  const login=await agent.post('/api/v1/session').set('Origin',config.origin).set('X-CSRF-Token',session.csrfToken).send({email:user.email,password}).expect(200);accounts[role]={user,agent,csrf:login.body.data.csrfToken};
 }
});
beforeEach(async()=>{
 Object.assign(process.env,settings);for(const name of ['orders','sales','receipts','jobs','integrationOutbox','integrationInbox','reportingReceipts','daily_sales_summary'])await db.collection(name).deleteMany({});
 sent=[];ctx={db,client,system:'billing',adapters:{issueReceipt:async()=>{throw Error('El modo local no necesita proveedor externo');},sendReceiptEmail:async value=>{sent.push(value);return {providerMessageId:'fake-receipt-message'};}}};
 order={_id:new ObjectId(),clientId:accounts.client.user._id,number:'PED-PRUEBA',status:'payment_confirmed',items:[{name:'Sándwich de prueba',quantity:2,unitPrice:6500,discount:0,lineTotal:13000}],amounts:{subtotal:13000,discount:0,deliveryFee:0,total:13000,currency:'CLP'},contact:{email:accounts.client.user.email},delivery:{method:'pickup'}};
 sale={_id:new ObjectId(),orderId:order._id,cashierId:accounts.cashier.user._id,total:13000,currency:'CLP',confirmedAt:new Date()};await db.collection('orders').insertOne(order);await db.collection('sales').insertOne(sale);
});
after(async()=>{if(db && /^sandwichdv_receipts_test_[a-f\d]{32}$/.test(db.databaseName))await db.dropDatabase();await client?.close();for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;});
const issue=async()=>{await db.collection('jobs').updateOne({type:'issue_receipt',resourceId:sale._id},{$setOnInsert:{status:'queued'}},{upsert:true});await workJob(ctx,'issue_receipt');return db.collection('receipts').findOne({saleId:sale._id});};

test('Comprobantes: el evento de pago encola y emite automáticamente sin proveedor externo',async()=>{
 const event={_id:new ObjectId(),type:'payments.approved',data:{orderId:order._id,saleId:sale._id}};
 await consumeEvent(ctx,event);await consumeEvent(ctx,event);await workJob(ctx,'issue_receipt');
 const receipt=await db.collection('receipts').findOne({saleId:sale._id});assert.ok(receipt);assert.equal(receipt.provider,'local_test');assert.match(receipt.number,/^PRUEBA-/);assert.equal(receipt.total,13000);assert.equal(receipt.documentUrl,'/documents/receipts/'+receipt._id);
 assert.equal(await db.collection('jobs').countDocuments({type:'issue_receipt'}),1);assert.equal(await db.collection('jobs').countDocuments({type:'send_receipt'}),1);assert.equal(await db.collection('integrationOutbox').countDocuments({type:'receipts.issued'}),1);assert.equal(sent.length,0);
});
test('Comprobantes: solicitudes pendientes de configuración se recuperan al habilitar modo local',async()=>{
 await db.collection('jobs').insertOne({type:'issue_receipt',resourceId:sale._id,status:'waiting_configuration',nextAttemptAt:new Date(Date.now()+3600000)});
 await workJob(ctx,'issue_receipt');assert.equal(await db.collection('receipts').countDocuments(),1);assert.equal((await db.collection('jobs').findOne({type:'issue_receipt'})).status,'completed');
});
test('Comprobantes: reintentos conservan documento y número sin duplicar emisión o reporte',async()=>{
 const first=await issue();for(let n=0;n<2;n++){await db.collection('jobs').updateOne({type:'issue_receipt'},{$set:{status:'retry'}});await workJob(ctx,'issue_receipt');}
 const receipt=await db.collection('receipts').findOne({saleId:sale._id});assert.equal(receipt._id.toHexString(),first._id.toHexString());assert.equal(receipt.number,first.number);assert.equal(await db.collection('receipts').countDocuments(),1);assert.equal(await db.collection('reportingReceipts').countDocuments(),1);
});
test('Comprobantes: acceso autorizado para cliente propio, cajero asignado y gerencia',async()=>{
 const receipt=await issue();for(const role of ['client','cashier','administrator','owner']) {const response=await accounts[role].agent.get(receipt.documentUrl).expect(200);assert.match(response.headers['content-type'],/text\/html/);assert.ok(response.text.includes(disclaimer));assert.equal(response.headers['cache-control'],'no-store');assert.ok(response.text.includes('13.000'));}
 for(const role of ['client_other','cashier_other'])await accounts[role].agent.get(receipt.documentUrl).expect(404);
 await accounts.dispatch.agent.get(receipt.documentUrl).expect(403);await request(app).get(receipt.documentUrl).expect(401);
});
test('Comprobantes: contenido escapa etiquetas y muestra descuentos, impresión y advertencia',async()=>{
 order.items[0].name='<script>no ejecutar</script>';await db.collection('orders').updateOne({_id:order._id},{$set:{items:order.items}});
 const receipt=await issue(),html=receiptHtml(receipt);assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>no ejecutar'));assert.ok(html.includes('receiptPrint'));assert.ok(html.includes('/boleta.js'));assert.ok(receiptText(receipt).includes(disclaimer));
 await db.collection('orders').updateOne({_id:order._id},{$set:{status:'cancelled'}});const page=await accounts.client.agent.get(receipt.documentUrl).expect(200);assert.ok(page.text.includes('Pedido anulado'));
});
test('Comprobantes: guardar el documento no depende del correo habilitado',async()=>{
 const receipt=await issue();await workJob(ctx,'send_receipt');assert.equal(sent.length,0);assert.equal((await db.collection('jobs').findOne({type:'send_receipt'})).status,'waiting_configuration');assert.equal((await db.collection('receipts').findOne({_id:receipt._id})).emailStatus,'queued');
});
test('Comprobantes: correo usa texto completo y un trabajo completado no se envía otra vez',async()=>{
 const receipt=await issue();process.env.RECEIPT_EMAIL_DELIVERY_ENABLED='true';await workJob(ctx,'send_receipt');assert.equal(sent.length,1);assert.equal(sent[0].to,accounts.client.user.email);assert.ok(sent[0].text.includes(disclaimer));assert.ok(sent[0].text.includes('Sándwich de prueba'));assert.ok(sent[0].subject.includes('prueba'));
 assert.equal((await db.collection('receipts').findOne({_id:receipt._id})).emailStatus,'sent');await db.collection('jobs').updateOne({type:'send_receipt'},{$set:{status:'retry'}});await workJob(ctx,'send_receipt');assert.equal(sent.length,1);
});
test('Comprobantes: fallo de correo conserva emisión y queda disponible para reintentar',async()=>{
 const receipt=await issue();process.env.RECEIPT_EMAIL_DELIVERY_ENABLED='true';ctx.adapters.sendReceiptEmail=async()=>{throw Object.assign(new Error('Fallo simulado'),{code:'EMAIL_DELIVERY_PENDING'});};await workJob(ctx,'send_receipt');assert.equal((await db.collection('jobs').findOne({type:'send_receipt'})).status,'retry');assert.equal(await db.collection('receipts').countDocuments(),1);await accounts.cashier.agent.get(receipt.documentUrl).expect(200);
});
test('Comprobantes: venta inexistente o montos diferentes no generan un documento inventado',async()=>{
 await db.collection('orders').updateOne({_id:order._id},{$set:{'amounts.total':500}});await issue();assert.equal(await db.collection('receipts').countDocuments(),0);assert.equal((await db.collection('jobs').findOne({type:'issue_receipt'})).status,'retry');
});
