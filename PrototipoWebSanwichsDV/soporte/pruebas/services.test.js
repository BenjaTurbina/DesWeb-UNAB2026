// Comprueba las operaciones del servidor con cuentas temporales y proveedores simulados.
process.env.GEOCODING_PROVIDER='coordinates';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import sharp from 'sharp';
import express from 'express';
import { DateTime } from 'luxon';
import { connectDatabase, createIndexes } from '../../backend/db.js';
import { createApp } from '../../backend/app.js';
import { hashPassword } from '../../backend/lib/security.js';
import { period, validRun } from '../../backend/lib/validation.js';
import { seed, stableId } from '../../scripts/seed.js';
import { config } from '../../backend/config.js';

const database = `sandwichdv_test_${randomUUID().replaceAll('-', '')}`;
let db, client, app, privateEmail, privatePayment, admin, customer, cashier, dispatcher;
let starts = 0, verificationStatus = 'approved';
const password = 'Test-Only-Password-2026!';
const adapters = {
  paymentConfigured: () => true,
  async validateEmail() { return { result: 'unknown', exists: null, active: null }; },
  async geocode(address) { return { latitude: -33.42761, longitude: -70.6467278, ...address, verified: true }; },
  async startPayment(payment) { starts++; return { provider: 'test', reference: payment._id.toHexString(), redirectUrl: 'https://example.test/pay' }; },
  async verifyPayment(payment) { return { reference: payment.providerReference, status: verificationStatus, amount: payment.amount, currency: 'CLP' }; }
};
async function identity(role) {
  const user = { _id: new ObjectId(), name: `Cuenta ${role}`, email: `${role}@example.test`, role, passwordHash: await hashPassword(password), active: true, emailVerified: true, activationStatus: 'ready' };
  await db.collection('users').insertOne(user);
  if (role === 'client') await db.collection('clients').insertOne({ _id: user._id, run: '12345678-5', phone: '+56912345678', address: { street: 'Av. Recoleta 450', commune: 'Recoleta', province: 'Santiago', region: 'Metropolitana de Santiago' } });
  const agent = request.agent(app);
  let session = (await agent.get('/api/v1/session').expect(200)).body.data;
  const login = await agent.post('/api/v1/session').set('Origin', config.origin).set('X-CSRF-Token', session.csrfToken).send({ email: user.email, password }).expect(200);
  session = login.body.data;
  return { user, agent, csrf: session.csrfToken, async mutate(method, path, body, key) { let call = agent[method](`/api/v1${path}`).set('Origin', config.origin).set('X-CSRF-Token', session.csrfToken); if (key) call = call.set('Idempotency-Key', key); return call.send(body); } };
}
before(async () => {
  ({ db, client } = await connectDatabase(database));
  await createIndexes(db); await seed(db);
  process.env.EMAIL_SERVICE_TOKEN = 'email-test-token-with-at-least-32-characters';
  process.env.PAYMENT_SERVICE_TOKEN = 'payment-test-token-with-at-least-32-characters';
  process.env.RECEIPT_SERVICE_TOKEN = 'receipt-test-token-with-at-least-32-characters';
  app = createApp({ db, client, adapters, rateLimits: false });
  // El transporte autenticado ya se prueba con procesos reales en systems.test.js.
  privateEmail = express().use((req, _res, next) => { req.serviceActor = 'clients'; next(); }).use(createApp({ db, client, adapters, rateLimits: false, system: 'clients' }));
  privatePayment = express().use((req, _res, next) => { req.serviceActor = 'payments'; next(); }).use(createApp({ db, client, adapters, rateLimits: false, system: 'payments' }));
  admin = await identity('administrator'); customer = await identity('client'); cashier = await identity('cashier'); dispatcher = await identity('dispatch');
  await db.collection('cashRegisters').insertOne({ active: true, name: 'Caja de pruebas', cashierId: cashier.user._id });
});
after(async () => {
  // Solo esta base aleatoria creada por la prueba puede eliminarse.
  if (db && /^sandwichdv_test_[a-f0-9]{32}$/.test(db.databaseName)) await db.dropDatabase();
  await client?.close();
});

test('S01/S03: catálogo, filtros, sesiones y proyección segura', async () => {
  const catalog = await request(app).get('/api/v1/products?limit=100').expect(200);
  assert.equal(catalog.body.data.length, 17);
  assert.deepEqual(catalog.body.data.map(product => product.id), Array.from({ length: 17 }, (_, index) => stableId(`html:${index + 1}`).toHexString()));
  assert.equal(catalog.body.meta.limit, 100);
  assert.equal('visible' in catalog.body.data[0], false);
  assert.equal('sourceKey' in catalog.body.data[0], false);
  await request(app).get('/api/v1/products?visible=true').expect(400);
  await request(app).get('/api/v1/products?scope=admin').expect(401);
  await request(app).get('/api/v1/products?available[$ne]=false').expect(400);
  await request(app).get('/api/v1/products?page=1e2').expect(400);
  const none = await request(app).get('/api/v1/products?q=%5B.*').expect(200);
  assert.equal(none.body.data.length, 0);
  const session = await customer.agent.get('/api/v1/session').expect(200);
  assert.equal(session.body.data.user.id, customer.user._id.toHexString());
  assert.equal(session.body.data.user.address.street, 'Av. Recoleta 450');
  assert.ok(!JSON.stringify(session.body).includes('passwordHash'));
  const anonymous = await request(app).get('/api/v1/session').expect(200);
  assert.equal(anonymous.body.data.user, null);
  assert.match(anonymous.headers['set-cookie'][0], /HttpOnly/);
});
test('S02/S04/S05/S12: CSRF, registro pendiente, RUN, duplicados y recuperación', async () => {
  await request(app).post('/api/v1/session').send({ email: 'client@example.test', password }).expect(403);
  const guest = request.agent(app);
  const session = (await guest.get('/api/v1/session')).body.data;
  const signup = { run: '11.111.111-1', name: 'Cliente de prueba', birthDate: '2000-01-01', sex: 'not_specified', email: 'pending@example.test', password, phone: '+56 9 9876 5432', address: { street: 'Calle Ejemplo 123', commune: 'Recoleta', province: 'Santiago', region: 'Metropolitana de Santiago' } };
  const post = (path, body) => guest.post(`/api/v1${path}`).set('Origin', config.origin).set('X-CSRF-Token', session.csrfToken).send(body);
  const registered = await post('/clients', signup).expect(201);
  assert.equal(registered.body.data.client.status, 'pending_verification');
  assert.equal(registered.body.data.client.emailVerified, false);
  await post('/clients', signup).expect(409);
  await post('/clients', { ...signup, run: '12345678-0' }).expect(422);
  await post('/clients', { ...signup, role: 'administrator' }).expect(422);
  await post('/session', { email: signup.email, password }).expect(403);
  const a = await post('/password-recovery-requests', { email: signup.email }).expect(202);
  const b = await post('/password-recovery-requests', { email: 'unknown@example.test' }).expect(202);
  assert.deepEqual(a.body.data, b.body.data);
  await request(app).post('/api/v1/internal/email-validations').send({ email: signup.email }).expect(403);
  await request(privateEmail).post('/api/v1/internal/email-validations').send({ email: signup.email }).expect(401);
  const validation = await request(privateEmail).post('/api/v1/internal/email-validations').set('Authorization', `Bearer ${process.env.EMAIL_SERVICE_TOKEN}`).send({ email: signup.email }).expect(200);
  assert.equal(validation.body.data.result, 'unknown');
});
test('S10/S11: imágenes reales, campos completos, privacidad y catálogo persistido', async () => {
  const dataBase64 = (await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ffa500' } }).png().toBuffer()).toString('base64');
  const editable = { name: 'Producto de prueba', description: 'Descripción válida para el producto.', price: 4500, category: 'sandwiches', tags: ['Palta'], visible: false, available: true, image: { mimeType: 'image/png', dataBase64 } };
  assert.equal((await customer.mutate('post', '/products', editable)).status, 403);
  const created = await admin.mutate('post', '/products', editable);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const product = created.body.data.product;
  const image = await request(app).get(product.image.url).expect(200);
  assert.equal(image.headers['content-type'], 'image/webp');
  const visible = (await request(app).get('/api/v1/products?limit=100')).body.data;
  assert.ok(!visible.some(p => p.id === product.id));
  const update = await admin.mutate('put', `/products/${product.id}`, { ...editable, price: 5500, image: { id: product.image.id } });
  assert.equal(update.status, 200);
  assert.equal(update.body.data.product.price, 5500);
  const persisted = update.body.data.product;
  assert.equal((await admin.mutate('put', `/products/${product.id}`, { ...editable, name: 'Producto actualizado desde administración', price: 5600, visible: true, available: false, image: { id: product.image.id } })).status, 200);
  assert.ok(!(await request(app).get('/api/v1/products?limit=100')).body.data.some(item => item.id === product.id));
  const published = await admin.mutate('put', `/products/${product.id}`, { ...editable, name: 'Producto actualizado desde administración', price: 5600, visible: true, available: true, image: { id: product.image.id } });
  assert.equal(published.status, 200);
  assert.equal(published.body.data.product.displayOrder, persisted.displayOrder);
  const catalogAfterEdit = (await request(app).get('/api/v1/products?limit=100')).body.data;
  assert.equal(catalogAfterEdit.at(-1).id, product.id);
  assert.equal(catalogAfterEdit.at(-1).price, 5600);
  const adminCatalog = (await admin.agent.get('/api/v1/products?scope=admin&limit=100')).body.data;
  assert.ok(adminCatalog.find(item => item.id === product.id).image.id);
  assert.equal((await admin.mutate('put', `/products/${product.id}`, { price: 5000 })).status, 422);
  assert.equal((await admin.mutate('post', '/products', { ...editable, image: { mimeType: 'image/png', dataBase64: 'bm90YW5pbWFnZQ==' } })).status, 422);
});
test('S15/S16/S17: personal pendiente y conservación del último administrador', async () => {
  await customer.agent.get('/api/v1/users').expect(403);
  const list = await admin.agent.get('/api/v1/users').expect(200);
  assert.equal(list.body.data.some(u => u.role === 'client'), false);
  assert.ok(!JSON.stringify(list.body).includes('passwordHash'));
  const data = { name: 'Despacho nuevo', email: 'new@example.test', role: 'dispatch', active: true };
  const created = await admin.mutate('post', '/users', data);
  assert.equal(created.status, 201);
  assert.equal(created.body.data.user.activationStatus, 'pending');
  const updated = await admin.mutate('put', `/users/${created.body.data.user.id}`, { ...data, name: 'Nombre actualizado' });
  assert.equal(updated.status, 200);
  const lastAdmin = await admin.mutate('put', `/users/${admin.user._id}`, { name: admin.user.name, email: admin.user.email, role: 'administrator', active: false });
  assert.equal(lastAdmin.status, 409);
  assert.equal(lastAdmin.body.error.code, 'LAST_ADMIN_REQUIRED');
  assert.equal((await admin.mutate('put', `/users/${customer.user._id}`, data)).status, 404);
});
test('S06/S07/S08/S13/S14/S18/S19/S20/S09: pedido a reporte sin duplicar cobros ni ventas', async () => {
  const quoteBody = { items: [{ productId: stableId('html:3').toHexString(), quantity: 2 }], deliveryMethod: 'pickup', branchId: stableId('branch:recoleta').toHexString() };
  const quoteResponse = await customer.mutate('post', '/order-quotes', quoteBody);
  assert.equal(quoteResponse.status, 200, JSON.stringify(quoteResponse.body));
  const quote = quoteResponse.body.data;
  assert.equal(quote.total, 13000);
  assert.equal((await customer.mutate('post', '/order-quotes', { ...quoteBody, total: 1 })).status, 422);
  assert.equal((await customer.mutate('post', '/order-quotes', { ...quoteBody, items: [...quoteBody.items, ...quoteBody.items] })).status, 422);
  const key = randomUUID();
  const [first, second] = await Promise.all([customer.mutate('post', '/orders', { quoteId: quote.quoteId }, key), customer.mutate('post', '/orders', { quoteId: quote.quoteId }, key)]);
  assert.deepEqual([first.status, second.status].sort(), [200, 201]);
  assert.equal(first.body.data.order.id, second.body.data.order.id);
  const order = first.body.data.order;
  const conflict = await customer.mutate('post', '/orders', { quoteId: new ObjectId().toHexString() }, key);
  assert.equal(conflict.status, 409);
  await dispatcher.agent.get(`/api/v1/orders/${order.id}/dispatch-note`).expect(409);
  const paymentKey = randomUUID();
  const paymentResponse = await customer.mutate('post', '/payments', { orderId: order.id, paymentMethod: 'webpay' }, paymentKey);
  assert.equal(paymentResponse.status, 201, JSON.stringify(paymentResponse.body));
  const payment = paymentResponse.body.data.payment;
  const replay = await customer.mutate('post', '/payments', { orderId: order.id, paymentMethod: 'webpay' }, paymentKey);
  assert.equal(replay.status, 200); assert.equal(starts, 1);
  await request(app).post(`/api/v1/payments/${payment.id}/confirmation`).send({ providerEventId: 'test-1', providerToken: 'test-token' }).expect(403);
  const confirm = () => request(privatePayment).post(`/api/v1/payments/${payment.id}/confirmation`).set('Authorization', `Bearer ${process.env.PAYMENT_SERVICE_TOKEN}`).send({ providerEventId: 'test-1', providerToken: 'test-token' });
  const confirmed = await confirm().expect(201);
  assert.equal(confirmed.body.data.preparationAllowed, true);
  await confirm().expect(200);
  assert.equal(await db.collection('sales').countDocuments({}), 1);
  const today = DateTime.now().setZone('America/Santiago').toISODate();
  const queue = await dispatcher.agent.get(`/api/v1/dispatch-orders?date=${today}`).expect(200);
  assert.equal(queue.body.data.length, 1);
  const note = await dispatcher.agent.get(`/api/v1/orders/${order.id}/dispatch-note`).expect(200);
  assert.equal(note.body.data.items[0].quantity, 2);
  assert.ok(!JSON.stringify(note.body).includes('unitPrice'));
  const saleId = confirmed.body.data.sale.id;
  const receipt = await cashier.mutate('post', `/sales/${saleId}/receipt`, {}, randomUUID());
  assert.equal(receipt.status, 202);
  assert.equal(receipt.body.data.receipt, undefined);
  await cashier.mutate('post', `/sales/${saleId}/receipt`, {}, randomUUID());
  assert.equal(await db.collection('jobs').countDocuments({ type: 'issue_receipt' }), 1);
  const beforeCancel = await admin.agent.get(`/api/v1/sales-reports?from=${today}&to=${today}&groupBy=hour`).expect(200);
  assert.equal(beforeCancel.body.data.summary.collectedTotal, 13000);
  assert.equal(beforeCancel.body.data.summary.validSalesCount, 1);
  const customerCancellation = await customer.mutate('put', `/orders/${order.id}/cancellation`, { reason: 'Solicitud de reembolso solo para prueba; no se procesa devolución real.' });
  assert.equal(customerCancellation.status, 200); assert.equal(customerCancellation.body.data.refundProcessed, false); assert.equal(customerCancellation.body.data.cancellation.refundRequested, true);
  const cancelled = await admin.mutate('put', `/orders/${order.id}/cancellation`, { reason: 'Solicitud de reembolso solo para prueba; no se procesa devolución real.' });
  assert.equal(cancelled.status, 200); assert.equal(cancelled.body.data.refundProcessed, false);
  assert.equal((await admin.mutate('put', `/orders/${order.id}/cancellation`, { reason: 'Solicitud de reembolso solo para prueba; no se procesa devolución real.' })).status, 200);
  assert.equal((await admin.mutate('put', `/orders/${order.id}/cancellation`, { reason: 'Un motivo completamente distinto' })).status, 409);
  await dispatcher.agent.get(`/api/v1/orders/${order.id}/dispatch-note`).expect(409);
  const afterCancel = await admin.agent.get(`/api/v1/sales-reports?from=${today}&to=${today}`).expect(200);
  const replayAfterCancellation = await confirm().expect(200);
  assert.equal(replayAfterCancellation.body.data.preparationAllowed, false);
  assert.equal(afterCancel.body.data.summary.commercialSalesTotal, 0);
  assert.equal(afterCancel.body.data.summary.collectedTotal, 13000);
  assert.equal(afterCancel.body.data.summary.refundedTotal, 0);
  const emptyQueue = await dispatcher.agent.get(`/api/v1/dispatch-orders?date=${today}`).expect(200);
  assert.equal(emptyQueue.body.data.length, 0);
});
test('S06/S07: cobertura, propiedad, expiración y cambio de precios', async () => {
  const items = [{ productId: stableId('html:3').toHexString(), quantity: 1 }];
  const delivery = await customer.mutate('post', '/order-quotes', { items, deliveryMethod: 'delivery', addressSource: 'account' });
  assert.equal(delivery.status, 200);
  assert.equal(delivery.body.data.delivery.fee, 0);
  const quoteBody = { items, deliveryMethod: 'pickup', branchId: stableId('branch:recoleta').toHexString() };
  const quote = (await customer.mutate('post', '/order-quotes', quoteBody)).body.data;
  await db.collection('products').updateOne({ _id: stableId('html:3') }, { $set: { price: 6600 } });
  const changed = await customer.mutate('post', '/orders', { quoteId: quote.quoteId }, randomUUID());
  assert.equal(changed.status, 409); assert.equal(changed.body.error.code, 'QUOTE_CHANGED');
  await db.collection('quotes').updateOne({ _id: new ObjectId(quote.quoteId) }, { $set: { expiresAt: new Date(0) } });
  assert.equal((await customer.mutate('post', '/orders', { quoteId: quote.quoteId }, randomUUID())).status, 409);
  const alien = new ObjectId();
  assert.equal((await admin.mutate('put', `/orders/${alien}/cancellation`, { reason: 'Motivo de anulación' })).status, 404);
});
test('Seguridad de recursos, rutas, JSON y fechas en Santiago', async () => {
  await request(app).get('/.env').expect(404);
  await request(app).get('/backend/server.js').expect(404);
  await request(app).delete('/api/v1/products/507f1f77bcf86cd799439011').expect(403);
  await request(app).get('/api/v1/users?role=client').expect(401);
  await admin.agent.get('/api/v1/users?role=client').expect(400);
  const malformed = await customer.agent.post('/api/v1/orders').set('Content-Type', 'application/json').send('{').expect(400);
  assert.equal(malformed.body.error.code, 'INVALID_JSON');
  const dst = period('2026-09-06');
  assert.equal((dst.$lt - dst.$gte) / 3600000, 23);
  assert.ok(validRun('12345678-5')); assert.ok(!validRun('12345678-0'));
  await admin.agent.get('/api/v1/sales-reports?from=2026-02-30&to=2026-03-01').expect(400);
});

test('S10: altas concurrentes reciben posiciones distintas y conservan el orden público', async () => {
  const dataBase64 = (await sharp({ create: { width: 2, height: 2, channels: 3, background: '#009999' } }).png().toBuffer()).toString('base64');
  const base = { description: 'Alta simultánea desde administración.', price: 4500, category: 'wraps', tags: [], visible: true, available: true, image: { mimeType: 'image/png', dataBase64 } };
  const responses = await Promise.all([1, 2].map(index => admin.mutate('post', '/products', { ...base, name: `Producto simultáneo ${index}` })));
  assert.ok(responses.every(response => response.status === 201));
  const products = responses.map(response => response.body.data.product);
  assert.notEqual(products[0].displayOrder, products[1].displayOrder);
  const catalog = (await request(app).get('/api/v1/products?limit=100').expect(200)).body.data;
  assert.deepEqual(catalog.slice(-2).map(product => product.id), products.sort((a, b) => a.displayOrder - b.displayOrder).map(product => product.id));
});
