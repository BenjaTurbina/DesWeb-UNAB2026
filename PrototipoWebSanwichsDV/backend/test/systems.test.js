import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ObjectId } from 'mongodb';
import { connectDatabase } from '../db.js';
import { seed, stableId } from '../../scripts/seed.js';
import { hashPassword } from '../lib/security.js';
import { startCluster } from '../systems/cluster.js';
import { systems, serviceOwner } from '../systems/registry.js';
import { root } from '../config.js';
import { createTransport } from '../systems/transport.js';
import sharp from 'sharp';
import { hash } from '../lib/security.js';

const database = `sandwichdv_systems_test_${randomUUID().replaceAll('-', '')}`;
const origin = 'http://127.0.0.1:4300', paymentToken = 'module-3-payment-service-test-token-123456';
let db, client, cluster, admin, customer, transport;
async function call(pathname, { method = 'GET', cookie, csrf, body, key, authorization } = {}) {
  const response = await fetch(origin + pathname, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Origin: origin, ...(cookie ? { Cookie: cookie } : {}), ...(csrf ? { 'X-CSRF-Token': csrf } : {}), ...(key ? { 'Idempotency-Key': key } : {}), ...(authorization ? { Authorization: authorization } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, body: await response.json(), cookie: response.headers.getSetCookie()[0]?.split(';')[0] };
}
async function login(role) {
  const session = await call('/api/v1/session');
  const signed = await call('/api/v1/session', { method: 'POST', cookie: session.cookie, csrf: session.body.data.csrfToken, body: { email: `${role}@example.test`, password: 'Only-Test-Password-2026!' } });
  assert.equal(signed.status, 200, JSON.stringify(signed.body));
  return { cookie: signed.cookie, csrf: signed.body.data.csrfToken };
}
async function waitFor(check) {
  const limit = Date.now() + 15000;
  while (Date.now() < limit) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 200)); }
  assert.fail('La entrega asíncrona no se completó dentro del plazo.');
}
before(async () => {
  ({ db, client } = await connectDatabase(database)); await seed(db);
  const passwordHash = await hashPassword('Only-Test-Password-2026!');
  for (const role of ['administrator','client','cashier']) {
    const user = { _id: new ObjectId(), role, name: `Prueba ${role}`, email: `${role}@example.test`, passwordHash, active: true, emailVerified: true, activationStatus: 'ready' };
    await db.collection('users').insertOne(user);
    if (role === 'client') await db.collection('clients').insertOne({ _id: user._id, run: '12345678-5', phone: '+56912345678', address: { street: 'Av. Recoleta 450', commune: 'Recoleta', province: 'Santiago', region: 'Metropolitana de Santiago' } });
    if (role === 'cashier') await db.collection('cashRegisters').insertOne({ cashierId: user._id, active: true, name: 'Caja temporal' });
  }
  await db.collection('inventoryLevels').insertOne({ _id: `${stableId('branch:recoleta')}:${stableId('html:3')}`, quantity: 2, reserved: 0 });
  cluster = await startCluster({ processFile: path.join(root, 'backend/test/fixtures/system-process.js'), env: { PORT: '4300', SYSTEM_PORT_BASE: '4200', APP_ORIGIN: origin, MONGODB_DATABASE: database, PAYMENT_SERVICE_TOKEN: paymentToken, INTEGRATION_DELIVERY_ENABLED: 'false' } });
  const keys = JSON.parse(await fs.readFile(path.join(root, '.local/systems-secrets.json'), 'utf8'));
  transport = createTransport({ actor: 'entry', keys, urls: Object.fromEntries(Object.keys(systems).map((name, index) => [name, `http://127.0.0.1:${4201 + index}`])) });
  admin = await login('administrator'); customer = await login('client');
});
after(async () => { await cluster?.stop(); if (db && /^sandwichdv_systems_test_[a-f0-9]{32}$/.test(db.databaseName)) await db.dropDatabase(); await client?.close(); });

test('M3: veinte contratos, S09 asignado y seis procesos privados distintos', async () => {
  assert.equal(new Set(Object.values(systems).flatMap(system => system.services.filter(id => /^S\d+$/.test(id)))).size, 20);
  assert.equal(serviceOwner('S09'), 'payments');
  const pids = [];
  for (const [index, name] of Object.keys(systems).entries()) {
    assert.equal((await fetch(`http://127.0.0.1:${4201 + index}/internal/health`)).status, 401);
    const response = await transport.request(name, '/internal/health', { method: 'GET', raw: true }); pids.push((await response.json()).pid);
  }
  assert.equal(new Set(pids).size, 6);
  const catalog = await call('/api/v1/products?limit=100'); assert.equal(catalog.status, 200); assert.equal(catalog.body.data.length, 17);
  const users = await call('/api/v1/users', customer); assert.equal(users.status, 403);
});

test('M3: transacción entre pedidos/inventario, pago, eventos, reporte y anulación sin duplicados', async () => {
  const quote = await call('/api/v1/order-quotes', { ...customer, method: 'POST', body: { items: [{ productId: stableId('html:3').toHexString(), quantity: 2 }], deliveryMethod: 'pickup', branchId: stableId('branch:recoleta').toHexString() } });
  assert.equal(quote.status, 200, JSON.stringify(quote.body));
  const key = randomUUID(), body = { quoteId: quote.body.data.quoteId };
  const responses = await Promise.all([1, 2].map(() => call('/api/v1/orders', { ...customer, method: 'POST', body, key })));
  assert.deepEqual(responses.map(response => response.status).sort(), [200,201], JSON.stringify(responses));
  const order = responses[0].body.data.order;
  assert.equal((await db.collection('inventoryLevels').findOne({})).quantity, 0);
  const payment = await call('/api/v1/payments', { ...customer, method: 'POST', key: randomUUID(), body: { orderId: order.id, paymentMethod: 'webpay' } });
  assert.equal(payment.status, 201, JSON.stringify(payment.body));
  const confirm = () => call(`/api/v1/payments/${payment.body.data.payment.id}/confirmation`, { method: 'POST', authorization: `Bearer ${paymentToken}`, body: { providerEventId: 'module3-event', providerToken: 'test-token' } });
  const paid = await confirm(); assert.equal(paid.status, 201, JSON.stringify(paid.body)); assert.equal((await confirm()).status, 200);
  assert.equal(await db.collection('sales').countDocuments(), 1);
  await waitFor(async () => (await db.collection('dispatchQueue').findOne({ orderId: new ObjectId(order.id) }))?.eligible === true && await db.collection('jobs').countDocuments({ type: 'issue_receipt' }) === 1);
  assert.equal(await db.collection('receipts').countDocuments(), 0);
  const cancelled = await call(`/api/v1/orders/${order.id}/cancellation`, { ...admin, method: 'PUT', body: { reason: 'Anulación de prueba entre sistemas.' } });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal((await db.collection('inventoryLevels').findOne({})).quantity, 2);
  await waitFor(async () => (await db.collection('dispatchQueue').findOne({ orderId: new ObjectId(order.id) }))?.eligible === false);
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());
  const report = await call(`/api/v1/sales-reports?from=${date}&to=${date}`, admin);
  assert.equal(report.status, 200, JSON.stringify(report.body)); assert.equal(report.body.data.summary.commercialSalesTotal, 0); assert.equal(report.body.data.summary.collectedTotal, 13000);
});

test('M3: reinicio de inventario conserva precios, datos y conectividad', async () => {
  await cluster.restart('inventory');
  const catalog = await call('/api/v1/products?limit=100'); assert.equal(catalog.status, 200, JSON.stringify(catalog.body)); assert.equal(catalog.body.data[0].name, 'Pollito Koreano');
});

test('M3: productos e imágenes atraviesan inventario y el coordinador sin perder referencias', async () => {
  const dataBase64 = (await sharp({ create: { width: 3, height: 3, channels: 3, background: '#0088aa' } }).png().toBuffer()).toString('base64');
  const body = { name: 'Producto distribuido', description: 'Fotografía procesada por inventario.', category: 'wraps', tags: [], price: 4900, visible: true, available: true, image: { mimeType: 'image/png', dataBase64 } };
  const created = await call('/api/v1/products', { ...admin, method: 'POST', body }); assert.equal(created.status, 201, JSON.stringify(created.body));
  const product = created.body.data.product;
  const image = await fetch(origin + product.image.url); assert.equal(image.status, 200); assert.equal((await sharp(Buffer.from(await image.arrayBuffer())).metadata()).format, 'webp');
  const updated = await call(`/api/v1/products/${product.id}`, { ...admin, method: 'PUT', body: { ...body, price: 5500, image: { id: product.image.id } } }); assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal((await call('/api/v1/products?limit=100')).body.data.find(item => item.id === product.id).price, 5500);
});

test('M3: degradación mantiene catálogo de lectura y rechaza escrituras hasta recuperar inventario', async () => {
  await call('/api/v1/products?limit=100'); await cluster.stopSystem('inventory');
  const cached = await call('/api/v1/products?limit=100'); assert.equal(cached.status, 200); assert.equal(cached.body.meta.stale, true);
  const denied = await call('/api/v1/products', { ...admin, method: 'POST', body: {} }); assert.equal(denied.status, 503);
  const before = await db.collection('quotes').countDocuments();
  const quote = await call('/api/v1/order-quotes', { ...customer, method: 'POST', body: { items: [{ productId: stableId('html:3').toHexString(), quantity: 1 }], deliveryMethod: 'pickup', branchId: stableId('branch:recoleta').toHexString() } });
  assert.equal(quote.status, 503); assert.equal(await db.collection('quotes').countDocuments(), before);
  await cluster.restart('inventory');
  assert.equal((await call('/api/v1/products?limit=100')).body.meta.stale, undefined);
});

test('M3: reservas expiran sin cobrar y restauran las unidades de la sucursal', async () => {
  const quote = await call('/api/v1/order-quotes', { ...customer, method: 'POST', body: { items: [{ productId: stableId('html:3').toHexString(), quantity: 1 }], deliveryMethod: 'pickup', branchId: stableId('branch:recoleta').toHexString() } });
  assert.equal(quote.status, 200, JSON.stringify(quote.body));
  const response = await call('/api/v1/orders', { ...customer, method: 'POST', key: randomUUID(), body: { quoteId: quote.body.data.quoteId } }); assert.equal(response.status, 201, JSON.stringify(response.body));
  const _id = new ObjectId(response.body.data.order.id);
  await db.collection('orders').updateOne({ _id }, { $set: { paymentExpiresAt: new Date(0) } });
  await waitFor(async () => (await db.collection('orders').findOne({ _id }))?.status === 'cancelled');
  assert.equal((await db.collection('inventoryLevels').findOne({})).quantity, 2);
  assert.equal(await db.collection('payments').countDocuments({ orderId: _id }), 0);
});

test('M3: autoridad de persistencia y de eventos no se obtiene con una cabecera de usuario', async () => {
  const keys = JSON.parse(await fs.readFile(path.join(root, '.local/systems-secrets.json'), 'utf8'));
  const urls = Object.fromEntries([...Object.keys(systems),'storage'].map((name, index) => [name, `http://127.0.0.1:${4201 + index}`]));
  const caller = createTransport({ actor: 'orders', keys, urls });
  await assert.rejects(caller.rpc('storage','/internal/storage',{ owner: 'inventory', collection: 'products', method: 'find', args: [{}] }), { code: 'DATA_AUTHORITY_DENIED' });
  await assert.rejects(caller.rpc('clients','/internal/repository',{ collection: 'users', method: 'updateOne', args: [{ _id: new ObjectId() }, { $set: { role: 'administrator' } }] }), { code: 'DATA_AUTHORITY_DENIED' });
  await assert.rejects(caller.rpc('dispatch','/internal/events',{ _id: new ObjectId(), source: 'orders', type: 'payments.approved', targets: ['dispatch'], data: {} }), { code: 'EVENT_SOURCE_INVALID' });
});

test('M3: confirmar correo consume un desafío una sola vez y no altera los nombres de estados existentes', async () => {
  const user = { _id: new ObjectId(), name: 'Cuenta pendiente', email: 'pending@example.test', role: 'client', active: true, emailVerified: false, activationStatus: 'pending' };
  await db.collection('users').insertOne(user);
  const value = 'a'.repeat(64);
  await db.collection('accountChallenges').insertOne({ userId: user._id, email: user.email, tokenHash: hash(value), purpose: 'verify_email', status: 'pending', expiresAt: new Date(Date.now() + 60000) });
  const send = originHeader => fetch(`${origin}/integrations/accounts/${value}`, { method: 'POST', headers: { Origin: originHeader, 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' });
  assert.equal((await send('https://example.invalid')).status, 403);
  assert.equal((await send(origin)).status, 200);
  assert.equal((await send(origin)).status, 410);
  const saved = await db.collection('users').findOne({ _id: user._id }); assert.equal(saved.activationStatus, 'ready'); assert.equal(saved.emailVerified, true);
});

test('M3: circuito abierto limita intentos y permite una comprobación tras el enfriamiento', async () => {
  let calls = 0, fail = true;
  const client = createTransport({ actor: 'entry', keys: { entry: 'test' }, urls: { inventory: 'http://127.0.0.1:1' }, threshold: 2, cooldown: 20, fetcher: async () => { calls++; if (fail) throw new TypeError('Network'); return Response.json({ ok: true }); } });
  await assert.rejects(client.request('inventory','/',{raw:true})); await assert.rejects(client.request('inventory','/',{raw:true}));
  await assert.rejects(client.request('inventory','/',{raw:true}), { code: 'CIRCUIT_OPEN' }); assert.equal(calls, 2);
  fail = false; await new Promise(resolve => setTimeout(resolve, 25)); assert.equal((await client.request('inventory','/',{raw:true})).status, 200); assert.equal(calls, 3);
});

test('M3: contexto de catálogo usa identificadores reales y la consulta de pedido conserva propiedad', async () => {
  const context = await call('/api/v1/catalog-context'); assert.equal(context.status, 200); assert.equal(context.body.data.branches.length, 3);
  assert.equal(context.body.data.branches.find(branch => branch.slug === 'recoleta').id, stableId('branch:recoleta').toHexString());
  const order = await db.collection('orders').findOne({});
  assert.equal((await call(`/api/v1/me/orders/${order._id}`, customer)).status, 200);
  const original = await db.collection('users').findOne({ role: 'client', email: 'client@example.test' });
  await db.collection('users').insertOne({ ...original, _id: new ObjectId(), email: 'other@example.test' });
  const other = await login('other');
  const response = await fetch(`${origin}/api/v1/me/orders/${order._id}`, { headers: { Cookie: other.cookie, 'X-User-Id': original._id.toHexString() } });
  assert.equal(response.status, 404);
});

test('M3: caída del verificador de correo conserva registro pendiente y trabajo duradero', async () => {
  const anonymous = await call('/api/v1/session');
  const registered = await call('/api/v1/clients', { method: 'POST', cookie: anonymous.cookie, csrf: anonymous.body.data.csrfToken, body: { name: 'Registro con proveedor caído', run: '11111111-1', email: 'outage@example.test', password: 'Only-Test-Password-2026!', phone: '+56912345678', birthDate: '2000-01-01', sex: 'not_specified', address: { street: 'Calle de prueba 123', commune: 'Santiago', province: 'Santiago', region: 'Metropolitana de Santiago' } } });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  const user = await db.collection('users').findOne({ email: 'outage@example.test' }); assert.equal(user.emailVerified, false); assert.equal(user.activationStatus, 'pending');
  assert.equal(await db.collection('jobs').countDocuments({ type: 'verify_email', resourceId: user._id }), 1);
});
