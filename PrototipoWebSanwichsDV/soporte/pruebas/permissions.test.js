// Comprueba qué acciones puede realizar cada rol y cómo se bloquean los accesos ajenos.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import { createApp } from '../../backend/app.js';
import { connectDatabase, createIndexes } from '../../backend/db.js';
import { hashPassword, sessionContext } from '../../backend/lib/security.js';
import { config } from '../../backend/config.js';
import { routes } from '../../backend/routes.js';
import { authorizeOperation, operationPolicies } from '../../backend/access/policies.js';
import { seed, stableId } from '../../scripts/seed.js';

const database = `sandwichdv_test_permissions_${randomUUID().replaceAll('-', '')}`;
const password = 'Only-Module-Four-Test-2026!';
let db, client, app, identities = {};
const roles = ['client', 'administrator', 'owner', 'cashier', 'dispatch'];
const adapters = { paymentConfigured: () => true, validateEmail: async () => ({ result: 'unknown', exists: null, active: null }) };

async function identity(role, suffix = '') {
  const user = { _id: new ObjectId(), name: `Prueba ${role}`, email: `${role}${suffix}@example.test`, role, passwordHash: await hashPassword(password), active: true, emailVerified: true, activationStatus: 'ready' };
  await db.collection('users').insertOne(user);
  if (role === 'client') await db.collection('clients').insertOne({ _id: user._id, run: user._id.toHexString(), phone: '+56912345678', address: { street: 'Calle de prueba 123', commune: 'Santiago', province: 'Santiago', region: 'Metropolitana' } });
  const agent = request.agent(app);
  const initial = (await agent.get('/api/v1/session').expect(200)).body.data;
  const login = await agent.post('/api/v1/session').set('Origin', config.origin).set('X-CSRF-Token', initial.csrfToken).send({ email: user.email, password }).expect(200);
  const csrf = login.body.data.csrfToken, cookie = login.headers['set-cookie'][0].split(';')[0];
  return { user, agent, csrf, cookie, mutate(method, path, body = {}) { return agent[method]('/api/v1' + path).set('Origin', config.origin).set('X-CSRF-Token', csrf).set('Idempotency-Key', randomUUID()).send(body); } };
}

before(async () => {
  ({ db, client } = await connectDatabase(database)); await createIndexes(db); await seed(db);
  app = createApp({ db, client, adapters, rateLimits: false });
  for (const role of roles) identities[role] = await identity(role);
});
after(async () => { if (db && /^sandwichdv_test_permissions_[a-f0-9]{32}$/.test(db.databaseName)) await db.dropDatabase(); await client?.close(); });

test('M4: los veintidós contratos tienen una política y cumplen la matriz de roles', () => {
  assert.equal(routes.length, 22);
  const expected = {
    S01: ['visitor', ...roles], S02: ['visitor'], S03: ['visitor', ...roles], S04: ['visitor'], S05: ['visitor', 'client'],
    S06: ['client'], S07: ['client'], S08: ['client'], S09: ['administrator', 'owner'], S10: ['administrator'], S11: ['administrator'],
    S12: [], S13: [], S14: ['cashier'], S15: ['administrator'], S16: ['administrator'], S17: ['administrator'], S18: ['administrator', 'client'],
    S19: ['administrator', 'dispatch'], S20: ['administrator', 'dispatch'], S21: ['administrator'], S22: ['administrator']
  };
  for (const [service, method] of routes) {
    assert.ok(operationPolicies[service]);
    for (const role of ['visitor', ...roles]) {
      const headers = { Origin: config.origin, 'X-CSRF-Token': 'test-csrf' };
      const ctx = { session: { csrfToken: 'test-csrf' }, user: role === 'visitor' ? null : { role, active: true, emailVerified: true, activationStatus: 'ready' }, req: { method: method.toUpperCase(), query: {}, get: name => headers[name] } };
      if (expected[service].includes(role)) assert.doesNotThrow(() => authorizeOperation(ctx, service), `${service}/${role}`);
      else assert.throws(() => authorizeOperation(ctx, service), error => [401,403].includes(error.status), `${service}/${role}`);
    }
  }
});

test('M4: dueño consulta catálogo completo pero no crea ni modifica productos', async () => {
  const hidden = stableId('html:1'), unavailable = stableId('html:2');
  await db.collection('products').updateOne({ _id: hidden }, { $set: { visible: false } });
  await db.collection('products').updateOne({ _id: unavailable }, { $set: { available: false } });
  const catalog = await identities.owner.agent.get('/api/v1/products?scope=admin&limit=100').expect(200);
  assert.ok(catalog.body.data.find(product => product.id === hidden.toHexString()));
  for (const role of ['client','owner','cashier','dispatch']) {
    await identities[role].mutate('post', '/products').expect(403);
    await identities[role].mutate('put', `/products/${hidden}`).expect(403);
  }
  const publicCatalog = await request(app).get('/api/v1/products?limit=100').expect(200);
  assert.ok(!publicCatalog.body.data.some(product => [hidden.toHexString(), unavailable.toHexString()].includes(product.id)));
  await request(app).get('/api/v1/products?available=false').expect(400);
  await identities.dispatch.agent.get('/api/v1/products?scope=admin').expect(403);
});

test('M4: autorregistro e inicio de sesión nuevos requieren visitante; recuperación no enumera cuentas', async () => {
  for (const role of roles) {
    await identities[role].mutate('post', '/clients').expect(403);
    await identities[role].mutate('post', '/session').expect(403);
  }
  for (const role of ['administrator','owner','cashier','dispatch']) await identities[role].mutate('post', '/password-recovery-requests', { email: 'missing@example.test' }).expect(403);
  const unknown = await identities.client.mutate('post', '/password-recovery-requests', { email: 'missing@example.test' }).expect(202);
  const known = await identities.client.mutate('post', '/password-recovery-requests', { email: identities.client.user.email }).expect(202);
  assert.deepEqual(known.body.data, unknown.body.data);
});

test('M4: verbos no definidos, HEAD implícito y eliminación histórica quedan bloqueados', async () => {
  for (const path of ['/products', '/orders', '/users']) {
    for (const actor of Object.values(identities)) await actor.mutate('delete', path + '/' + new ObjectId()).expect(403);
  }
  await request(app).delete('/api/v1/products').expect(403);
  await request(app).head('/api/v1/products').expect(405);
  const unsupported = await request(app).put('/api/v1/order-quotes').send({}).expect(405);
  assert.equal(unsupported.headers.allow, 'POST');
  await request(app).patch('/api/v1/users/' + new ObjectId()).send({}).expect(405);
  await request(app).get('/api/v1/does-not-exist').expect(404);
});

test('M4: entrada rechaza roles, CSRF y rutas técnicas antes de reenviar', async () => {
  const forwarded = [];
  const forward = async (service, _req, res) => { forwarded.push(service); res.json({ data: {} }); };
  forward.context = req => sessionContext(req, null, db);
  const entry = createApp({ forward, rateLimits: false });
  await request(entry).post('/api/v1/products').set('Cookie', identities.owner.cookie).set('Origin', config.origin).set('X-CSRF-Token', identities.owner.csrf).send({}).expect(403);
  await request(entry).post('/api/v1/products').set('X-User-Role', 'administrator').set('X-User-Id', identities.administrator.user._id.toHexString()).send({}).expect(401);
  await request(entry).post('/api/v1/products').set('Cookie', identities.administrator.cookie).send({}).expect(403);
  for (const path of ['/internal/email-validations', `/payments/${new ObjectId()}/confirmation`, `/sales/${new ObjectId()}/receipt`]) {
    await request(entry).post('/api/v1' + path).set('Authorization', 'Bearer ' + 'private-token-not-for-browsers-123456').send({}).expect(403);
  }
  assert.equal(forwarded.length, 0);
  await request(entry).post('/api/v1/products').set('Cookie', identities.administrator.cookie).set('Origin', config.origin).set('X-CSRF-Token', identities.administrator.csrf).send({name:'Producto autorizado',description:'Descripción válida para el menú.',price:5000,category:'sandwiches',tags:[],visible:true,available:true,image:{mimeType:'image/png',dataBase64:'AAAA'}}).expect(200);
  assert.deepEqual(forwarded, ['S10']);
});

test('M4: cliente no consulta ni paga pedidos o cotizaciones ajenas', async () => {
  const other = await identity('client', '-other');
  const body = { items: [{ productId: stableId('html:3').toHexString(), quantity: 1 }], deliveryMethod: 'pickup', branchId: stableId('branch:recoleta').toHexString() };
  const quote = (await identities.client.mutate('post', '/order-quotes', body).expect(200)).body.data;
  await other.mutate('post', '/orders', { quoteId: quote.quoteId }).expect(404);
  const order = (await identities.client.mutate('post', '/orders', { quoteId: quote.quoteId }).expect(201)).body.data.order;
  await other.agent.get(`/api/v1/me/orders/${order.id}`).expect(404);
  await other.mutate('post', '/payments', { orderId: order.id, paymentMethod: 'webpay' }).expect(404);
  await other.mutate('put', `/orders/${order.id}/cancellation`, { reason: 'Intento sin permiso administrativo' }).expect(404);
  const ownOrders = await identities.client.agent.get('/api/v1/me/orders').expect(200);
  assert.ok(ownOrders.body.data.some(entry => entry.id === order.id));
  assert.ok(!(await other.agent.get('/api/v1/me/orders').expect(200)).body.data.some(entry => entry.id === order.id));
  await identities.client.agent.get(`/api/v1/me/orders/${order.id}`).expect(200);
});

test('M4: cajero solicita boleta solo para una venta de su caja; administrador no hereda ese permiso', async () => {
  const saleId = new ObjectId();
  await db.collection('sales').insertOne({ _id: saleId, orderId: new ObjectId(), paymentId: new ObjectId(), cashierId: identities.cashier.user._id, cashRegisterId: new ObjectId(), total: 6500, currency: 'CLP', confirmedAt: new Date() });
  const other = await identity('cashier', '-other');
  await other.mutate('post', `/sales/${saleId}/receipt`).expect(404);
  await identities.administrator.mutate('post', `/sales/${saleId}/receipt`).expect(403);
  await identities.cashier.mutate('post', `/sales/${saleId}/receipt`).expect(202);
  await identities.cashier.mutate('post', `/sales/${saleId}/receipt`).expect(202);
  assert.equal(await db.collection('jobs').countDocuments({ type: 'issue_receipt', resourceId: saleId }), 1);
});

test('M4: anulación administrativa respeta estado, motivo y auditoría única', async () => {
  for (const state of ['dispatched', 'delivered']) {
    const _id = new ObjectId();
    await db.collection('orders').insertOne({ _id, number: 'TEST-' + _id, clientId: identities.client.user._id, status: state });
    await identities.administrator.mutate('put', `/orders/${_id}/cancellation`, { reason: 'No puede anular después del despacho' }).expect(409);
    assert.equal(await db.collection('auditEvents').countDocuments({ service: 'S18', resourceId: _id }), 0);
  }
  const targetClient = await identity('client', '-cancellation-target');
  const orderId = new ObjectId();
  await db.collection('orders').insertOne({ _id: orderId, number: 'TEST-' + orderId, clientId: targetClient.user._id, status: 'pending_payment', items: [], delivery: { method: 'pickup' }, amounts: { subtotal: 0, discount: 0, deliveryFee: 0, total: 0, currency: 'CLP' }, receivedAt: new Date() });
  for (const role of ['owner','cashier','dispatch']) await identities[role].mutate('put', `/orders/${orderId}/cancellation`, { reason: 'Anulación solicitada sin privilegios' }).expect(403);
  await identities.client.mutate('put', `/orders/${orderId}/cancellation`, { reason: 'Pedido de otro cliente' }).expect(404);
  const ownOrderId = new ObjectId();
  await db.collection('orders').insertOne({ _id: ownOrderId, number: 'TEST-' + ownOrderId, clientId: identities.client.user._id, status: 'pending_payment', items: [], delivery: { method: 'pickup' }, amounts: { subtotal: 0, discount: 0, deliveryFee: 0, total: 0, currency: 'CLP' }, receivedAt: new Date() });
  const clientCancel = await identities.client.mutate('put', `/orders/${ownOrderId}/cancellation`, { reason: 'Anulación del pedido propio' }).expect(200);
  assert.equal(clientCancel.body.data.status, 'cancelled');
  const adminOrderId = new ObjectId();
  await db.collection('orders').insertOne({ _id: adminOrderId, number: 'TEST-' + adminOrderId, clientId: targetClient.user._id, status: 'pending_payment', items: [], delivery: { method: 'pickup' }, amounts: { subtotal: 0, discount: 0, deliveryFee: 0, total: 0, currency: 'CLP' }, receivedAt: new Date() });
  await identities.administrator.mutate('put', `/orders/${adminOrderId}/cancellation`, { reason: 'x' }).expect(422);
  const cancel = () => identities.administrator.mutate('put', `/orders/${adminOrderId}/cancellation`, { reason: 'Anulación administrativa de prueba' });
  await cancel().expect(200); await cancel().expect(200);
  const audit = await db.collection('auditEvents').find({ service: 'S18', resourceId: adminOrderId }).toArray();
  assert.equal(audit.length, 1); assert.ok(audit[0].actorId.equals(identities.administrator.user._id));
  assert.equal(audit[0].actorRole, 'administrator'); assert.ok(audit[0].requestId); assert.equal('body' in audit[0], false);
});

test('M4: último administrador conserva acceso; cambio de rol revoca la sesión anterior', async () => {
  const admin = identities.administrator;
  await admin.mutate('put', `/users/${admin.user._id}`, { name: admin.user.name, email: admin.user.email, role: 'administrator', active: false }).expect(409);
  assert.equal(await db.collection('auditEvents').countDocuments({ service: 'S17', resourceId: admin.user._id }), 0);
  const temporary = await identity('owner', '-revoked');
  await temporary.agent.get('/api/v1/products?scope=admin').expect(200);
  await admin.mutate('put', `/users/${temporary.user._id}`, { name: temporary.user.name, email: temporary.user.email, role: 'dispatch', active: true }).expect(200);
  await temporary.agent.get('/api/v1/products?scope=admin').expect(401);
  assert.equal(await db.collection('auditEvents').countDocuments({ service: 'S17', resourceId: temporary.user._id }), 1);
});

test('M4: cuenta deshabilitada y sesión vencida no conservan acceso operativo', async () => {
  const temporary = await identity('administrator', '-disabled');
  await db.collection('users').updateOne({ _id: temporary.user._id }, { $set: { active: false } });
  await temporary.agent.get('/api/v1/users').expect(403);
  const anonymous = (await temporary.agent.get('/api/v1/session').expect(200)).body.data;
  assert.equal(anonymous.authenticated, false);
  // Una cookie de cuenta inhabilitada no debe dejar atrapada la pantalla de acceso.
  const signed = await temporary.agent.post('/api/v1/session').set('Origin', config.origin).set('X-CSRF-Token', anonymous.csrfToken).send({ email: identities.client.user.email, password }).expect(200);
  assert.equal(signed.body.data.user.id, identities.client.user._id.toHexString());
  assert.equal(await db.collection('sessions').countDocuments({ userId: temporary.user._id }), 0);
  const expired = await identity('owner', '-expired');
  await db.collection('sessions').updateMany({ userId: expired.user._id }, { $set: { expiresAt: new Date(0) } });
  await expired.agent.get('/api/v1/products?scope=admin').expect(401);
});

test('M4: si falla auditoría se revierte la creación de personal y su trabajo de activación', async () => {
  const faultyDb = { collection(name) { return name === 'auditEvents' ? { insertOne: async () => { throw new Error('Fallo controlado de auditoría'); } } : db.collection(name); } };
  const faultyApp = createApp({ db: faultyDb, client, adapters, rateLimits: false });
  await request(faultyApp).post('/api/v1/users').set('Cookie', identities.administrator.cookie).set('Origin', config.origin).set('X-CSRF-Token', identities.administrator.csrf).send({ name: 'Cuenta para reversión', email: 'rollback@example.test', role: 'dispatch', active: true }).expect(500);
  assert.equal(await db.collection('users').countDocuments({ email: 'rollback@example.test' }), 0);
  const jobs = await db.collection('jobs').find({ type: 'activate_staff' }).toArray();
  for (const job of jobs) assert.ok(await db.collection('users').findOne({ _id: job.resourceId }));
});
