// Comprueba las respuestas del proveedor externo de emisión con datos simulados.
process.env.RECEIPT_PROVIDER='disabled';
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { connectDatabase, createIndexes, transaction } from '../../backend/db.js';
import { projectEvent, saleSnapshot, initializeReporting } from '../../backend/reporting/projections.js';
import consultarReporte from '../../backend/reporting/query.js';
import { workJob } from '../../backend/systems/worker.js';

const database = `sandwichdv_reporting_test_${randomUUID().replaceAll('-', '')}`;
let db, client;
const names = ['daily_sales_summary','reportingSales','reportingReceipts','reportingState','orders','sales','receipts','jobs','integrationOutbox'];
before(async () => { ({db,client}=await connectDatabase(database)); await createIndexes(db); });
beforeEach(async () => { for (const name of names) await db.collection(name).deleteMany({}); });
after(async () => { if (db && /^sandwichdv_reporting_test_[a-f\d]{32}$/.test(db.databaseName)) await db.dropDatabase(); await client?.close(); });
function paid(date = '2026-11-07T15:00:00Z') {
  const order = { _id:new ObjectId(),status:'payment_confirmed',items:[{productId:new ObjectId(),name:'Sándwich de prueba',quantity:2,unitPrice:6500}],contact:{email:'private@example.test',name:'PRIVATE_PERSON'},delivery:{address:{street:'PRIVATE_STREET'}} };
  const sale = { _id:new ObjectId(),orderId:order._id,total:13000,confirmedAt:new Date(date) };
  return {order,sale,event:{type:'payments.approved',data:{orderId:order._id,saleId:sale._id,sale:saleSnapshot(sale,order)}}};
}
const apply = event => transaction({db,client},session=>projectEvent(db,event,session));
const report = (query={}) => consultarReporte({db,req:{query:{from:'2026-11-07',to:'2026-11-07',...query}}}).then(value=>value.data);

test('M9: pagos repetidos no duplican agregaciones y la consulta no lee colecciones transaccionales',async()=>{
  const {event}=paid(); await apply(event);await apply(event);
  const restricted = { collection(name) { assert.ok(!['orders','sales','receipts'].includes(name));return db.collection(name); } };
  const data=(await consultarReporte({db:restricted,req:{query:{from:'2026-11-07',to:'2026-11-07'}}})).data;
  assert.equal(data.summary.collectedTotal,13000);assert.equal(data.summary.validSalesCount,1);assert.equal(data.bestSeller.quantity,2);assert.equal(data.recentSales.length,1);
  const stored=JSON.stringify(await db.collection('reportingSales').find({}).toArray());assert.ok(!stored.includes('PRIVATE_'));assert.ok(!stored.includes('email'));assert.ok(!stored.includes('unitPrice":null'));
});
test('M9: anulación repetida elimina la venta comercial y conserva el dinero cobrado',async()=>{
  const {order,event}=paid(); await apply(event);
  const cancelled={type:'orders.cancelled',data:{orderId:order._id}};await apply(cancelled);await apply(cancelled);
  const data=await report();assert.equal(data.summary.validSalesCount,0);assert.equal(data.summary.commercialSalesTotal,0);assert.equal(data.summary.collectedTotal,13000);assert.equal(data.summary.refundedTotal,0);assert.equal(data.bestSeller,null);assert.equal(data.series.length,0);
});
test('M9: anulación anterior al evento de pago no resucita la venta',async()=>{
  const {order,event}=paid();await apply({type:'orders.cancelled',data:{orderId:order._id}});await apply(event);
  const data=await report();assert.equal(data.summary.collectedTotal,13000);assert.equal(data.summary.validSalesCount,0);
});
test('M9: documentos y ventas usan su propia fecha local y no duplican folios',async()=>{
  const {order,sale,event}=paid('2026-11-08T02:59:00Z');await apply(event);
  const receipt={id:new ObjectId().toHexString(),saleId:sale._id.toHexString(),orderId:order._id.toHexString(),number:'TEST-001',total:13000,issuedAt:new Date('2026-11-08T03:01:00Z')};
  await apply({type:'receipts.issued',data:{orderId:order._id,receipt}});await apply({type:'receipts.issued',data:{orderId:order._id,receipt}});
  assert.equal((await report()).summary.validSalesCount,1);assert.equal((await report()).summary.issuedReceiptsCount,0);
  const next=await report({from:'2026-11-08',to:'2026-11-08'});assert.equal(next.summary.validSalesCount,0);assert.equal(next.summary.issuedReceiptsCount,1);assert.equal(next.documents.length,1);
  assert.equal((await report({groupBy:'hour'})).series.length,1);
});
test('M9: backfill reanudable conserva datos originales e incorpora anulaciones históricas',async()=>{
  const {order,sale}=paid();order.status='cancelled';await db.collection('orders').insertOne(order);await db.collection('sales').insertOne(sale);
  await initializeReporting(db,client);await initializeReporting(db,client);
  const data=await report();assert.equal(data.summary.collectedTotal,13000);assert.equal(data.summary.validSalesCount,0);assert.deepEqual(await db.collection('sales').findOne({_id:sale._id}),sale);
});
test('M9: datos personales adicionales y recursos cruzados se rechazan sin alterar agregados',async()=>{
  const {event}=paid();event.data.sale.email='private@example.test';await assert.rejects(apply(event),{code:'VALIDATION_ERROR'});delete event.data.sale.email;
  event.data.sale.orderId=new ObjectId().toHexString();await assert.rejects(apply(event),{code:'REPORT_EVENT_INVALID'});assert.equal(await db.collection('daily_sales_summary').countDocuments(),0);
});
test('M9: el período de reportes conserva el límite de 366 días',async()=>{
  await assert.rejects(report({from:'2025-01-01',to:'2026-11-07'}),{code:'VALIDATION_ERROR'});
});

test('M10: paginación de documentos conserva el total sin duplicar ni omitir boletas',async()=>{
  const {order,sale,event}=paid();await apply(event);
  for(let index=0;index<3;index++) {
    const receipt={id:new ObjectId().toHexString(),saleId:new ObjectId().toHexString(),orderId:order._id.toHexString(),number:`TEST-${index}`,total:sale.total,issuedAt:new Date('2026-11-07T16:00:00Z')};
    await apply({type:'receipts.issued',data:{orderId:order._id,receipt}});
  }
  const first=await report({documentsPage:'1',documentsLimit:'2'}),last=await report({documentsPage:'2',documentsLimit:'2'});
  assert.equal(first.documentPagination.total,3);assert.equal(first.documentPagination.totalPages,2);assert.equal(first.documents.length,2);assert.equal(last.documents.length,1);
  assert.equal(new Set([...first.documents,...last.documents].map(row=>row.id)).size,3);assert.equal(last.summary.issuedReceiptsCount,3);
  await assert.rejects(report({documentsLimit:'1001'}),{code:'VALIDATION_ERROR'});
});

test('M10: trabajo de boleta con adaptador de prueba persiste documento y evento recuperables',async()=>{
  const {order,sale,event}=paid();await apply(event);await db.collection('orders').insertOne(order);await db.collection('sales').insertOne(sale);
  await db.collection('jobs').insertOne({type:'issue_receipt',resourceId:sale._id,status:'queued'});
  const previous=process.env.INTEGRATION_DELIVERY_ENABLED;process.env.INTEGRATION_DELIVERY_ENABLED='true';
  let issued=0;
  try {
    const ctx={db,client,system:'billing',adapters:{issueReceipt:async()=>{issued++;return {number:'TEST-NOT-A-TAX-RECEIPT',documentUrl:'https://example.test/receipt',issuedAt:'2026-11-07T16:00:00Z'};}}};
    await workJob(ctx,'issue_receipt');
    assert.equal((await db.collection('jobs').findOne({type:'issue_receipt'})).status,'completed');
    assert.equal(await db.collection('integrationOutbox').countDocuments({type:'receipts.issued'}),1);
    assert.equal((await report()).summary.issuedReceiptsCount,1);
    await db.collection('jobs').updateOne({type:'issue_receipt'},{$set:{status:'retry'}});await workJob(ctx,'issue_receipt');
    assert.equal(issued,1);assert.equal(await db.collection('receipts').countDocuments(),1);assert.equal((await report()).summary.issuedReceiptsCount,1);
  } finally {if(previous===undefined) delete process.env.INTEGRATION_DELIVERY_ENABLED;else process.env.INTEGRATION_DELIVERY_ENABLED=previous;}
});
