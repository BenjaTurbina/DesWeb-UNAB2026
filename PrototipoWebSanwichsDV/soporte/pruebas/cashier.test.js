// Comprueba el acceso a caja, sus ventas y las solicitudes de boletas.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import { connectDatabase, createIndexes } from '../../backend/db.js';
import { createApp } from '../../backend/app.js';
import { hashPassword } from '../../backend/lib/security.js';
import { config } from '../../backend/config.js';

const database = 'sandwichdv_test_cashier_' + randomUUID().replaceAll('-', '');
const date = '2026-11-05', password = 'Only-Cashier-Test-2026!';
let db, client, app, first, second, clientAccount, admin, owner, dispatch;
const fixtureSales = [];
async function identity(role, suffix = '') {
  const user = { _id: new ObjectId(), role, name: 'Cuenta de prueba ' + role, email: role + suffix + '@example.test', passwordHash: await hashPassword(password), active: true, emailVerified: true, activationStatus: 'ready' };
  await db.collection('users').insertOne(user);
  const agent = request.agent(app), initial = (await agent.get('/api/v1/session')).body.data;
  const login = await agent.post('/api/v1/session').set('Origin', config.origin).set('X-CSRF-Token', initial.csrfToken).send({ email: user.email, password }).expect(200);
  return { user, agent, csrf: login.body.data.csrfToken, mutate(method, path, body, key = randomUUID()) { return agent[method]('/api/v1' + path).set('Origin', config.origin).set('X-CSRF-Token', login.body.data.csrfToken).set('Idempotency-Key', key).send(body); } };
}
async function sale(account, index, { day = date, cancelled = false, issued = false, approved = true, unsafeLink = false } = {}) {
  const _id = new ObjectId(), orderId = new ObjectId(), paymentId = new ObjectId();
  const confirmedAt = new Date(`${day}T15:${String(index).padStart(2,'0')}:00Z`);
  await db.collection('orders').insertOne({ _id: orderId, number: 'PED-' + index + '-' + _id, status: cancelled ? 'cancelled' : 'payment_confirmed', contact: { email: 'private-customer@example.test', phone: '+56900000000' }, delivery: { address: 'PRIVATE_CUSTOMER_ADDRESS' } });
  await db.collection('payments').insertOne({ _id: paymentId, orderId, status: approved ? 'approved' : 'pending', provider: 'test', encryptedProviderToken: 'PRIVATE_PAYMENT_TOKEN', providerReference: 'PRIVATE_REFERENCE' });
  const record = { _id, orderId, paymentId, cashierId: account.user._id, cashRegisterId: account.registerId, number: 'VEN-' + index + '-' + _id, total: 5000, currency: 'CLP', confirmedAt };
  await db.collection('sales').insertOne(record);
  if (issued) await db.collection('receipts').insertOne({ saleId: _id, number: 'BOL-' + _id, documentUrl: unsafeLink ? 'javascript:alert(1)' : 'https://example.test/receipt.pdf', issuedAt: confirmedAt, emailStatus: 'sent', recipientEmail: 'private-customer@example.test' });
  return record;
}
before(async () => {
  ({ db, client } = await connectDatabase(database)); await createIndexes(db);
  app = createApp({ db, client, rateLimits: false });
  first = await identity('cashier'); second = await identity('cashier','-other');
  clientAccount = await identity('client'); admin = await identity('administrator'); owner = await identity('owner'); dispatch = await identity('dispatch');
  for (const account of [first, second]) { account.registerId = new ObjectId(); await db.collection('cashRegisters').insertOne({ _id: account.registerId, name: account === first ? 'Caja propia' : 'FOREIGN_REGISTER', cashierId: account.user._id, active: true }); }
  fixtureSales.push(await sale(first, 1), await sale(first, 2, { issued: true }), await sale(first, 3, { cancelled: true }));
  await sale(second, 4); await sale(first, 5, { day: '2026-11-04' });
});
after(async () => { if (db && /^sandwichdv_test_cashier_[a-f0-9]{32}$/.test(db.databaseName)) await db.dropDatabase(); await client?.close(); });

test('Caja: consulta exclusiva del cajero y sin parámetros para suplantar otra cuenta', async () => {
  await request(app).get('/api/v1/me/cash-register?date=' + date).expect(401);
  for (const account of [clientAccount, admin, owner, dispatch]) await account.agent.get('/api/v1/me/cash-register?date=' + date).expect(403);
  await first.agent.get(`/api/v1/me/cash-register?date=${date}&cashierId=${second.user._id}`).expect(400);
  await first.agent.get(`/api/v1/me/cash-register?date=${date}&role=administrator`).expect(400);
});

test('Caja: resumen y movimientos incluyen solo ventas propias de la fecha y omiten datos sensibles', async () => {
  const response = await first.agent.get('/api/v1/me/cash-register?date=' + date).expect(200);
  assert.equal(response.body.meta.total, 3);
  assert.deepEqual(response.body.data.summary, { salesCount: 3, collectedTotal: 15000, issuedReceiptsCount: 1, pendingReceiptsCount: 2, cancelledSalesCount: 1 });
  assert.deepEqual(response.body.data.sales.map(item => item.id), [...fixtureSales].reverse().map(item => item._id.toHexString()));
  assert.equal(response.body.data.registers.length, 1); assert.equal(response.body.data.registers[0].name, 'Caja propia');
  for (const secret of ['PRIVATE_PAYMENT_TOKEN', 'PRIVATE_REFERENCE', 'PRIVATE_CUSTOMER_ADDRESS', 'private-customer@example.test', 'FOREIGN_REGISTER', 'passwordHash']) assert.ok(!JSON.stringify(response.body).includes(secret), secret);
  assert.ok(response.body.data.sales.every(item => item.payment.status === 'approved'));
});

test('Caja: paginación, fecha vacía y formatos inválidos no mezclan resultados ni alteran el resumen', async () => {
  const firstPage = await first.agent.get(`/api/v1/me/cash-register?date=${date}&limit=2&page=1`).expect(200);
  const secondPage = await first.agent.get(`/api/v1/me/cash-register?date=${date}&limit=2&page=2`).expect(200);
  assert.equal(firstPage.body.data.sales.length, 2); assert.equal(secondPage.body.data.sales.length, 1);
  assert.equal(firstPage.body.meta.totalPages, 2); assert.deepEqual(firstPage.body.data.summary, secondPage.body.data.summary);
  const empty = await first.agent.get('/api/v1/me/cash-register?date=2026-11-03').expect(200);
  assert.equal(empty.body.data.sales.length, 0); assert.equal(empty.body.data.summary.collectedTotal, 0);
  assert.equal(empty.body.data.registers[0].active, true);
  for (const query of ['date=2026-02-30', `date=${date}&limit=101`, `date=${date}&page=0`, '']) await first.agent.get('/api/v1/me/cash-register?' + query).expect(400);
});

test('Caja: venta propia solicita boleta con CSRF e idempotencia y luego muestra el documento real', async () => {
  const id = fixtureSales[0]._id, key = randomUUID();
  await first.agent.post(`/api/v1/sales/${id}/receipt`).send({}).expect(403);
  await second.mutate('post', `/sales/${id}/receipt`, {}).expect(404);
  await first.mutate('post', `/sales/${id}/receipt`, {}, key).expect(202);
  await first.mutate('post', `/sales/${id}/receipt`, {}, key).expect(202);
  await first.mutate('post', `/sales/${id}/receipt`, {}).expect(202);
  assert.equal(await db.collection('jobs').countDocuments({ type: 'issue_receipt', resourceId: id }), 1);
  await db.collection('receipts').insertOne({ saleId: id, number: 'BOL-REAL-EN-PRUEBA', issuedAt: new Date(), documentUrl: 'https://example.test/completed.pdf', emailStatus: 'queued' });
  const response = await first.agent.get('/api/v1/me/cash-register?date=' + date).expect(200);
  const item = response.body.data.sales.find(item => item.id === id.toHexString());
  assert.equal(item.receipt.documentUrl, 'https://example.test/completed.pdf'); assert.equal(item.canRequestReceipt, false);
  assert.equal(item.receipt.emailStatus, 'queued');
});

test('Caja: consulta financiera no concede confirmación de pagos, validación de cuentas ni administración', async () => {
  await first.mutate('post', `/payments/${fixtureSales[0].paymentId}/confirmation`, { providerEventId: 'fake', providerToken: 'fake' }).expect(403);
  await first.mutate('post', '/internal/email-validations', { email: 'example@example.test' }).expect(403);
  await first.agent.get('/api/v1/users').expect(403);
  await first.mutate('post', '/users', {}).expect(403);
  await first.mutate('put', '/users/' + first.user._id, {}).expect(403);
  await first.agent.get('/api/v1/sales-reports?from=' + date + '&to=' + date).expect(403);
});

test('Caja: no ofrece emitir sin pago aprobado ni devuelve enlaces ejecutables de documentos', async () => {
  const pending = await sale(first, 6, { day: '2026-11-06', approved: false });
  const unsafe = await sale(first, 7, { day: '2026-11-06', issued: true, unsafeLink: true });
  const response = await first.agent.get('/api/v1/me/cash-register?date=2026-11-06').expect(200);
  assert.equal(response.body.data.sales.find(item => item.id === pending._id.toHexString()).canRequestReceipt, false);
  assert.equal(response.body.data.sales.find(item => item.id === unsafe._id.toHexString()).receipt.documentUrl, null);
});
