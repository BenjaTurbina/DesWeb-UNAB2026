// Comprueba la comunicación y las operaciones del proyecto con procesos separados.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID,randomBytes,createHmac,createCipheriv } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import path from 'node:path';
import { ObjectId } from 'mongodb';
import { connectDatabase } from '../../backend/db.js';
import { seed, stableId } from '../../scripts/seed.js';
import { hashPassword, verifyPassword } from '../../backend/lib/security.js';
import { startCluster } from '../../backend/systems/cluster.js';
import { systems, serviceOwner } from '../../backend/systems/registry.js';
import { root } from '../../backend/config.js';
import { createTransport } from '../../backend/systems/transport.js';
import sharp from 'sharp';
import { hash } from '../../backend/lib/security.js';
import { SecretProvider } from '../../backend/gateway/secret-provider.js';
import { systemUrls } from '../../backend/systems/registry.js';
import { serviceCredentials } from '../../backend/integration/credentials.js';
import { privateFetch,closePrivateConnections } from '../../backend/integration/private-http.js';
import { saleSnapshot } from '../../backend/reporting/projections.js';
import { enqueueEvent } from '../../backend/systems/events.js';
import { remoteDatabase } from '../../backend/systems/repository.js';
import { fingerprint } from '../../backend/lib/idempotency.js';

const database = `sandwichdv_systems_test_${randomUUID().replaceAll('-', '')}`;
const origin = 'http://127.0.0.1:4300', paymentToken = 'module-3-payment-service-test-token-123456';
const recoletaHtml3Level = `${stableId('branch:recoleta')}:${stableId('html:3')}`;
const emailEncryptionKey=randomBytes(32).toString('hex');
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
  for (const role of ['administrator','client','cashier','owner','dispatch']) {
    const user = { _id: new ObjectId(), role, name: `Prueba ${role}`, email: `${role}@example.test`, passwordHash, active: true, emailVerified: true, activationStatus: 'ready' };
    await db.collection('users').insertOne(user);
    if (role === 'client') await db.collection('clients').insertOne({ _id: user._id, run: '12345678-5', phone: '+56912345678', address: { street: 'Av. Recoleta 450', commune: 'Recoleta', province: 'Santiago', region: 'Metropolitana de Santiago' } });
    if (role === 'cashier') await db.collection('cashRegisters').insertOne({ cashierId: user._id, active: true, name: 'Caja temporal' });
  }
  await db.collection('inventoryLevels').updateOne({ _id: `${stableId('branch:recoleta')}:${stableId('html:3')}` }, { $set: { quantity: 2, reserved: 0 } }, { upsert: true });
  cluster = await startCluster({ processFile: path.join(root, 'soporte/pruebas/fixtures/system-process.js'), env: { PORT: '4300', SYSTEM_PORT_BASE: '4200', APP_ORIGIN: origin, MONGODB_DATABASE: database, INTEGRATION_ENCRYPTION_KEY: emailEncryptionKey, PAYMENT_SERVICE_TOKEN: paymentToken, EMAIL_SERVICE_TOKEN: 'module-4-email-private-test-token-123456', RECEIPT_SERVICE_TOKEN: 'module-4-receipt-private-test-token-123456', INTEGRATION_DELIVERY_ENABLED: 'false' } });
  const keys = {};
  transport = createTransport({ actor: 'entry', keys, urls: systemUrls(4200) });
  admin = await login('administrator'); customer = await login('client');
});
after(async () => { closePrivateConnections();await cluster?.stop(); if (db && /^sandwichdv_systems_test_[a-f0-9]{32}$/.test(db.databaseName)) await db.dropDatabase(); await client?.close(); });

test('M3: veintidós contratos, S09 separado y siete procesos privados distintos', async () => {
  assert.equal(new Set(Object.values(systems).flatMap(system => system.services.filter(id => /^S\d+$/.test(id)))).size, 22);
  assert.equal(serviceOwner('S09'), 'reporting');
  const pids = [];
  for (const [index, name] of Object.keys(systems).entries()) {
    await assert.rejects(fetch(`https://127.0.0.1:${name === 'reporting' ? 4209 : 4201 + index}/internal/health`));
    const response = await transport.request(name, '/internal/health', { method: 'GET', raw: true }); pids.push((await response.json()).pid);
  }
  assert.equal(new Set(pids).size, 7);
  const catalog = await call('/api/v1/products?limit=100'); assert.equal(catalog.status, 200); assert.equal(catalog.body.data.length, 17);
  const users = await call('/api/v1/users', customer); assert.equal(users.status, 403);
});

test('M3: stock por sucursal se consulta, limita el catálogo y persiste ajustes aislados', async () => {
  const productId = stableId('html:3'), recoleta = stableId('branch:recoleta'), providencia = stableId('branch:providencia');
  await db.collection('inventoryLevels').updateOne({ _id: `${providencia}:${productId}` }, { $set: { productId, branchId: providencia, quantity: 0, reserved: 0 } }, { upsert: true });
  const catalog = await call(`/api/v1/products?available=true&limit=100&branchId=${recoleta}`);
  assert.equal(catalog.status, 200, JSON.stringify(catalog.body));
  const recoletaItem = catalog.body.data.find(item => item.id === productId.toHexString());
  assert.equal(recoletaItem.branchAvailable, true); assert.equal(recoletaItem.branchAvailableQuantity, 2);
  const initial = await call(`/api/v1/inventory?branchId=${recoleta}`, admin);
  assert.equal(initial.status, 200, JSON.stringify(initial.body));
  assert.equal(initial.body.data.items.find(item => item.productId === productId.toHexString()).quantity, 2);
  const adjusted = await call('/api/v1/inventory/adjustments', { ...admin, method: 'POST', body: { branchId: providencia.toHexString(), productId: productId.toHexString(), delta: 4 } });
  assert.equal(adjusted.status, 200, JSON.stringify(adjusted.body)); assert.equal(adjusted.body.data.item.quantity, 4);
  const otherBranch = await call(`/api/v1/products?available=true&limit=100&branchId=${providencia}`);
  assert.equal(otherBranch.body.data.find(item => item.id === productId.toHexString()).branchAvailableQuantity, 4);
  const unchanged = await db.collection('inventoryLevels').findOne({ _id: `${recoleta}:${productId}` });
  assert.equal(unchanged.quantity, 2);
  const excessive = await call('/api/v1/inventory/adjustments', { ...admin, method: 'POST', body: { branchId: providencia.toHexString(), productId: productId.toHexString(), delta: -5 } });
  assert.equal(excessive.status, 409);
  assert.equal((await db.collection('inventoryLevels').findOne({ _id: `${providencia}:${productId}` })).quantity, 4);
});

test('M3: transacción entre pedidos/inventario, pago, eventos, reporte y anulación sin duplicados', async () => {
  const quote = await call('/api/v1/order-quotes', { ...customer, method: 'POST', body: { items: [{ productId: stableId('html:3').toHexString(), quantity: 2 }], deliveryMethod: 'pickup', branchId: stableId('branch:recoleta').toHexString() } });
  assert.equal(quote.status, 200, JSON.stringify(quote.body));
  const key = randomUUID(), body = { quoteId: quote.body.data.quoteId };
  const responses = await Promise.all([1, 2].map(() => call('/api/v1/orders', { ...customer, method: 'POST', body, key })));
  assert.deepEqual(responses.map(response => response.status).sort(), [200,201], JSON.stringify(responses));
  const order = responses[0].body.data.order;
  assert.equal((await db.collection('inventoryLevels').findOne({ _id: recoletaHtml3Level })).quantity, 0);
  const payment = await call('/api/v1/payments', { ...customer, method: 'POST', key: randomUUID(), body: { orderId: order.id, paymentMethod: 'webpay' } });
  assert.equal(payment.status, 201, JSON.stringify(payment.body));
  const confirm = async () => {
    const technical = createTransport({ actor: 'payments', keys: {}, urls: { payments: 'https://127.0.0.1:4204' } });
    const response = await technical.request('payments', `/api/v1/payments/${payment.body.data.payment.id}/confirmation`, { method: 'POST', raw: true, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paymentToken}` }, body: JSON.stringify({ providerEventId: 'module3-event', providerToken: 'test-token' }) });
    return { status: response.status, body: await response.json() };
  };
  const paid = await confirm(); assert.equal(paid.status, 201, JSON.stringify(paid.body)); assert.equal((await confirm()).status, 200);
  assert.equal(await db.collection('sales').countDocuments(), 1);
  await waitFor(async () => (await db.collection('dispatchQueue').findOne({ orderId: new ObjectId(order.id) }))?.eligible === true && await db.collection('jobs').countDocuments({ type: 'issue_receipt' }) === 1);
  assert.equal(await db.collection('receipts').countDocuments(), 0);
  const cancelled = await call(`/api/v1/orders/${order.id}/cancellation`, { ...admin, method: 'PUT', body: { reason: 'Anulación de prueba entre sistemas.' } });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal((await db.collection('inventoryLevels').findOne({ _id: recoletaHtml3Level })).quantity, 2);
  await waitFor(async () => (await db.collection('dispatchQueue').findOne({ orderId: new ObjectId(order.id) }))?.eligible === false);
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());
  await waitFor(async () => (await db.collection('reportingSales').findOne({ _id: order.id }))?.cancelled === true);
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
  const malformed = await call('/api/v1/products', { ...admin, method: 'POST', body: {} }); assert.equal(malformed.status, 422);
  const denied = await call('/api/v1/products', { ...admin, method: 'POST', body: {name:'Producto no persistido',description:'Alta durante una caída de inventario.',price:5000,category:'sandwiches',tags:[],visible:true,available:true,image:{mimeType:'image/png',dataBase64:'AAAA'}} }); assert.equal(denied.status, 503);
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
  assert.equal((await db.collection('inventoryLevels').findOne({ _id: recoletaHtml3Level })).quantity, 2);
  assert.equal(await db.collection('payments').countDocuments({ orderId: _id }), 0);
});

test('M3: autoridad de persistencia y de eventos no se obtiene con una cabecera de usuario', async () => {
  const keys = {};
  const urls = systemUrls(4200);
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
  const form = await fetch(`${origin}/integrations/accounts/${value}`);
  assert.equal(form.status, 200); assert.equal(form.headers.get('Referrer-Policy'), 'strict-origin'); await form.text();
  const send = originHeader => fetch(`${origin}/integrations/accounts/${value}`, { method: 'POST', headers: { Origin: originHeader, 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' });
  assert.equal((await send('null')).status, 403);
  assert.equal((await send('https://example.invalid')).status, 403);
  let confirmation;
  for (let attempt = 0; attempt < 20; attempt++) {
    confirmation = await send(origin);
    if (confirmation.status !== 503) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(confirmation.status, 200);
  assert.equal((await send(origin)).status, 410);
  const saved = await db.collection('users').findOne({ _id: user._id }); assert.equal(saved.activationStatus, 'ready'); assert.equal(saved.emailVerified, true);
});

test('Recuperación: formulario y cambio de contraseña atraviesan el gateway conservando origen y privacidad', async () => {
  const source = await db.collection('users').findOne({ email: 'client@example.test' });
  const userId = new ObjectId(), value = randomBytes(32).toString('hex'), password = 'Reset-Only-Test-2026!';
  await db.collection('users').insertOne({ ...source, _id: userId, email: 'password-recovery@example.test' });
  await db.collection('sessions').insertOne({ userId, tokenHash: hash(randomUUID()), createdAt: new Date(), expiresAt: new Date(Date.now() + 60000) });
  await db.collection('accountChallenges').insertOne({ userId, email: 'password-recovery@example.test', tokenHash: hash(value), purpose: 'recover_password', status: 'pending', expiresAt: new Date(Date.now() + 60000) });
  const url = `${origin}/integrations/accounts/${value}`, form = await fetch(url);
  assert.equal(form.status, 200); assert.equal(form.headers.get('Referrer-Policy'), 'strict-origin'); assert.equal(form.headers.get('Cache-Control'), 'no-store');
  assert.match(await form.text(), /autocomplete="new-password"/);
  const submit = (originHeader, passwordConfirmation = password) => fetch(url, { method: 'POST', headers: { Origin: originHeader, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ password, passwordConfirmation }) });
  for (const rejected of ['null', 'https://external.example.test']) {
    const response = await submit(rejected); assert.equal(response.status, 403); assert.equal((await response.json()).error.code, 'CSRF_INVALID');
  }
  const mismatch = await submit(origin, 'Different-Only-Test-2026!'); assert.equal(mismatch.status, 422); assert.match(await mismatch.text(), /Las contraseñas no coinciden/);
  assert.equal(mismatch.headers.get('Referrer-Policy'), 'strict-origin');
  const response = await submit(origin); assert.equal(response.status, 200); assert.match(await response.text(), /Solicitud completada/);
  const saved = await db.collection('users').findOne({ _id: userId }); assert.equal(await verifyPassword(password, saved.passwordHash), true);
  assert.equal(await db.collection('sessions').countDocuments({ userId }), 0);
  const reused = await submit(origin); assert.equal(reused.status, 410); await reused.json();
});

test('M3: circuito abierto limita intentos y permite una comprobación tras el enfriamiento', async () => {
  let calls = 0, fail = true;
  const client = createTransport({ actor: 'entry', keys: { entry: 'test' }, urls: { inventory: 'http://127.0.0.1:1' }, threshold: 2, cooldown: 20, fetcher: async () => { calls++; if (fail) throw new TypeError('Network'); return Response.json({ ok: true }); } });
  await assert.rejects(client.request('inventory','/api/v1/products',{method:'GET',raw:true})); await assert.rejects(client.request('inventory','/api/v1/products',{method:'GET',raw:true}));
  await assert.rejects(client.request('inventory','/api/v1/products',{method:'GET',raw:true}), { code: 'CIRCUIT_OPEN' }); assert.equal(calls, 2);
  fail = false; await new Promise(resolve => setTimeout(resolve, 25)); assert.equal((await client.request('inventory','/api/v1/products',{method:'GET',raw:true})).status, 200); assert.equal(calls, 3);
});

test('M3: contexto de catálogo usa identificadores reales y la consulta de pedido conserva propiedad', async () => {
  const context = await call('/api/v1/catalog-context'); assert.equal(context.status, 200); assert.equal(context.body.data.branches.length, 3);
  assert.equal(context.body.data.branches.find(branch => branch.slug === 'recoleta').id, stableId('branch:recoleta').toHexString());
  const order = await db.collection('orders').findOne({});
  assert.equal((await call(`/api/v1/me/orders/${order._id}`, customer)).status, 200);
  const original = await db.collection('users').findOne({ role: 'client', email: 'client@example.test' });
  const deliveredOrder = { _id: new ObjectId(), clientId: original._id, number: 'PED-HISTORIAL-ENTREGADO', status: 'delivered', receivedAt: new Date(), items: [], delivery: { method: 'pickup', branchId: stableId('branch:recoleta'), branchName: 'Recoleta', fee: 0 }, amounts: { subtotal: 0, discount: 0, deliveryFee: 0, total: 0, currency: 'CLP' } };
  await db.collection('orders').insertOne(deliveredOrder);
  const ownHistory = await call('/api/v1/me/orders', customer);
  assert.equal(ownHistory.status, 200); assert.ok(ownHistory.body.data.some(item => item.id === deliveredOrder._id.toHexString() && item.status === 'delivered'));
  await db.collection('users').insertOne({ ...original, _id: new ObjectId(), email: 'other@example.test' });
  const other = await login('other');
  const response = await fetch(`${origin}/api/v1/me/orders/${order._id}`, { headers: { Cookie: other.cookie, 'X-User-Id': original._id.toHexString() } });
  assert.equal(response.status, 404);
  const otherHistory = await call('/api/v1/me/orders', other);
  assert.equal(otherHistory.status, 200); assert.ok(!otherHistory.body.data.some(item => item.id === deliveredOrder._id.toHexString()));
});

test('M3: caída del verificador de correo conserva registro pendiente y trabajo duradero', async () => {
  const anonymous = await call('/api/v1/session');
  const registered = await call('/api/v1/clients', { method: 'POST', cookie: anonymous.cookie, csrf: anonymous.body.data.csrfToken, body: { name: 'Registro con proveedor caído', run: '11111111-1', email: 'outage@example.test', password: 'Only-Test-Password-2026!', phone: '+56912345678', birthDate: '2000-01-01', sex: 'not_specified', address: { street: 'Calle de prueba 123', commune: 'Santiago', province: 'Santiago', region: 'Metropolitana de Santiago' } } });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  const user = await db.collection('users').findOne({ email: 'outage@example.test' }); assert.equal(user.emailVerified, false); assert.equal(user.activationStatus, 'pending');
  assert.equal(await db.collection('jobs').countDocuments({ type: 'verify_email', resourceId: user._id }), 1);
});

test('Registro: valida el dígito con o sin guion y acepta RUN compacto como cuenta pendiente', async () => {
  const anonymous = await call('/api/v1/session');
  const signup = { run:'15849438-5', name:'Prueba de registro', birthDate:'1992-06-18', sex:'male', email:'registration-validation@example.test', password:'Only-Test-Password-2026!', phone:'912345678', address:{street:'Calle de prueba 1234',commune:'Recoleta',province:'Santiago',region:'Metropolitana de Santiago'} };
  const send = body => call('/api/v1/clients',{method:'POST',cookie:anonymous.cookie,csrf:anonymous.body.data.csrfToken,body});
  const before = await Promise.all(['users','clients','jobs'].map(name=>db.collection(name).countDocuments()));
  for (const run of [signup.run,'12394534K','12394534-K','223947548','22394754-8']) {
    const rejected = await send({...signup,run});
    assert.equal(rejected.status,422);
    assert.ok(rejected.body.error.fields.some(issue=>issue.field==='body.run' && issue.message.includes('verificador')));
  }
  assert.deepEqual(await Promise.all(['users','clients','jobs'].map(name=>db.collection(name).countDocuments())),before);
  const accepted = await send({...signup,run:'222222222'});
  assert.equal(accepted.status,201,JSON.stringify(accepted.body));
  const user = await db.collection('users').findOne({email:signup.email});
  assert.equal(user.activationStatus,'pending'); assert.equal(user.emailVerified,false);
  const profile = await db.collection('clients').findOne({_id:user._id});
  assert.equal(profile.run,'22222222-2'); assert.equal(profile.phone,'+56912345678');
  assert.equal(await db.collection('jobs').countDocuments({resourceId:user._id,type:'verify_email'}),1);
  const duplicate = await send({...signup,run:'22.222.222-2',email:'registration-duplicate@example.test'});
  assert.equal(duplicate.status,409);
  assert.equal(duplicate.body.error.code,'RUN_ALREADY_USED');
  assert.equal(await db.collection('users').countDocuments({email:'registration-duplicate@example.test'}),0);
});

test('M4: entrada y servicio privado aplican roles sin confiar en cabeceras del navegador', async () => {
  const owner = await login('owner');
  assert.equal((await call('/api/v1/products?scope=admin', owner)).status, 200);
  const direct = await transport.request('inventory', '/api/v1/products', { method: 'POST', raw: true, headers: { Cookie: owner.cookie, Origin: origin, 'X-CSRF-Token': owner.csrf, 'Content-Type': 'application/json', 'X-User-Role': 'administrator' }, body: '{}' });
  assert.equal(direct.status, 401); // Falta la firma del contexto del gateway.
  const ownerUser=await db.collection('users').findOne({role:'owner'});
  const signedHeaders=(await SecretProvider.local()).contextHeaders({target:'inventory',method:'POST',pathname:'/api/v1/products',body:'{}',cookie:owner.cookie,user:ownerUser,requestId:randomUUID()});
  const withContext=await transport.request('inventory','/api/v1/products',{method:'POST',raw:true,headers:{Cookie:owner.cookie,Origin:origin,'X-CSRF-Token':owner.csrf,'Content-Type':'application/json',...signedHeaders},body:'{}'});
  assert.equal(withContext.status,403);
  const forged = await fetch(`${origin}/api/v1/users`, { headers: { Cookie: customer.cookie, 'X-User-Role': 'administrator', 'X-User-Id': (await db.collection('users').findOne({ role: 'administrator' }))._id.toHexString() } });
  assert.equal(forged.status, 403);
  await cluster.stopSystem('inventory');
  try {
    const rejected = await call('/api/v1/products', { ...owner, method: 'POST', body: {} });
    assert.equal(rejected.status, 403, JSON.stringify(rejected.body));
    assert.equal(rejected.body.error.code, 'FORBIDDEN');
  } finally { await cluster.restart('inventory'); }
});

test('M4: identidad técnica requiere canal privado, emisor permitido y token de propósito', async () => {
  const pathname = '/api/v1/internal/email-validations', email = 'technical@example.test';
  const emailToken = 'module-4-email-private-test-token-123456';
  assert.equal((await call(pathname, { method: 'POST', authorization: `Bearer ${emailToken}`, body: { email } })).status, 403);
  const keys = {};
  const clients = createTransport({ actor: 'clients', keys, urls: { clients: 'https://127.0.0.1:4201' } });
  const send = authorization => clients.request('clients', pathname, { raw: true, method: 'POST', headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) }, body: JSON.stringify({ email }) });
  assert.equal((await send()).status, 401);
  assert.equal((await send('Bearer invalid')).status, 401);
  assert.equal((await send(`Bearer ${emailToken}`)).status, 200);
  const body=JSON.stringify({email});
  const signedHeaders=(await SecretProvider.local()).contextHeaders({target:'clients',method:'POST',pathname,body,requestId:randomUUID()});
  const wrongCaller = await transport.request('clients', pathname, { raw: true, method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${emailToken}`,...signedHeaders }, body });
  assert.equal(wrongCaller.status, 403);
  const identity = await transport.rpc('clients', '/internal/access-context', { sid: customer.cookie.slice('sid='.length) });
  assert.deepEqual(Object.keys(identity.user).sort(), ['_id','activationStatus','active','emailVerified','role'].sort());
  await assert.rejects(clients.rpc('clients', '/internal/access-context', { sid: 'not-authorized' }), { status: 403 });
});

test('M4: auditoría persistida respeta autoridad y rechaza modificar o borrar registros', async () => {
  const audit = await db.collection('inventory_auditEvents').findOne({ service: 'S10' });
  assert.ok(audit); assert.equal(audit.actorRole, 'administrator'); assert.ok(audit.requestId);
  assert.equal('password' in audit, false); assert.equal('body' in audit, false);
  const keys = {};
  const inventory = createTransport({ actor: 'inventory', keys, urls: { storage: 'https://127.0.0.1:4207' } });
  for (const method of ['updateOne','deleteMany']) await assert.rejects(inventory.rpc('storage', '/internal/storage', { owner: 'inventory', collection: 'auditEvents', method, args: [{ _id: audit._id }, { $set: { actorRole: 'owner' } }] }), { status: 403, code: 'AUDIT_APPEND_ONLY' });
  assert.ok(await db.collection('inventory_auditEvents').findOne({ _id: audit._id }));
});

test('M4: cambio de rol revoca acceso también en la entrada pública de procesos reales', async () => {
  const owner = await login('owner');
  const account = await db.collection('users').findOne({ role: 'owner' });
  const update = await call(`/api/v1/users/${account._id}`, { ...admin, method: 'PUT', body: { name: account.name, email: account.email, role: 'dispatch', active: true } });
  assert.equal(update.status, 200, JSON.stringify(update.body));
  assert.equal((await call('/api/v1/products?scope=admin', owner)).status, 401);
  assert.equal(await db.collection('clients_auditEvents').countDocuments({ service: 'S17', resourceId: account._id }), 1);
});

test('Caja: consulta propia atraviesa pagos, pedidos y facturación sin ampliar permisos', async () => {
  const cashier = await login('cashier');
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());
  const response = await call('/api/v1/me/cash-register?date=' + date, cashier);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(serviceOwner('C03'), 'payments');
  assert.equal(response.body.data.summary.salesCount, 1); assert.equal(response.body.data.summary.collectedTotal, 13000);
  assert.equal(response.body.data.sales[0].payment.status, 'approved');
  assert.equal(response.body.data.sales[0].order.status, 'cancelled');
  assert.equal(response.body.data.registers.length, 1);
  assert.ok(!JSON.stringify(response.body).includes('providerToken'));
  assert.equal((await call('/api/v1/me/cash-register?date=' + date, customer)).status, 403);
  assert.equal((await call('/api/v1/users', cashier)).status, 403);
});

async function privateQuery(query,{cookie,variables}={}) {
  const body=JSON.stringify({query,...(variables?{variables}:{})});
  const identity=cookie?await transport.rpc('clients','/internal/access-context',{sid:cookie.slice(4)}):{user:null};
  const signed=(await SecretProvider.local()).contextHeaders({target:'graphql',method:'POST',pathname:'/graphql',body,cookie:cookie || '',user:identity.user,requestId:randomUUID()});
  const response=await transport.request('graphql','/graphql',{method:'POST',raw:true,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...signed},body});
  return {status:response.status,body:await response.json()};
}
test('M5: GraphQL ejecuta en otro proceso privado y no está expuesto por la entrada',async()=>{
  const health=await transport.request('graphql','/internal/health',{method:'GET',raw:true});
  assert.equal(health.status,200); assert.equal((await health.json()).name,'graphql');
  await assert.rejects(fetch('https://127.0.0.1:4208/graphql',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}));
  const denied=await call('/graphql',{method:'POST',body:{query:'{catalog{meta{total}}}'}});
  assert.equal(denied.status,401); assert.ok(denied.body.requestId);
  assert.equal((await call('/api/v1/graphql',{method:'POST',body:{query:'{catalog{meta{total}}}'}})).status,403);
  const catalog=await privateQuery('{catalog(limit:2){data{id name price image{url}} meta{total limit}}}');
  assert.equal(catalog.status,200); assert.equal(catalog.body.errors,undefined,JSON.stringify(catalog.body));
  assert.equal(catalog.body.data.catalog.data.length,2); assert.equal(catalog.body.data.catalog.meta.limit,2);
});

test('M5: BFF compone inventario y pedido propio mediante contratos HTTP',async()=>{
  const order=await db.collection('orders').findOne({clientId:(await db.collection('users').findOne({email:'client@example.test'}))._id});
  const query='query($id:ID!){catalog(limit:1){data{id name}} order(orderId:$id){id status totals{total currency} items{name quantity} delivery{method}}}';
  const response=await privateQuery(query,{cookie:customer.cookie,variables:{id:order._id.toHexString()}});
  assert.equal(response.status,200); assert.equal(response.body.errors,undefined,JSON.stringify(response.body));
  assert.equal(response.body.data.order.id,order._id.toHexString()); assert.equal(response.body.data.order.status,order.status);
  const other=await login('other');
  const denied=await privateQuery(query,{cookie:other.cookie,variables:{id:order._id.toHexString()}});
  assert.equal(denied.body.data.order,null); assert.equal(denied.body.errors[0].extensions.status,404);
  assert.equal(denied.body.data.catalog.data.length,1);
  const staff=await privateQuery('query($id:ID!){order(orderId:$id){id}}',{cookie:admin.cookie,variables:{id:order._id.toHexString()}});
  assert.equal(staff.body.errors[0].extensions.status,403);
});

test('M5: BFF rechaza escritura, introspección y exceso de alias sin modificar datos',async()=>{
  const count=await db.collection('products').countDocuments();
  for (const query of ['mutation{createUser}','{__schema{types{name}}}', '{'+Array.from({length:9},(_,index)=>`a${index}:catalog{meta{total}}`).join(' ')+'}']) {
    const response=await privateQuery(query); assert.ok([400,405].includes(response.status),JSON.stringify(response));
  }
  assert.equal(await db.collection('products').countDocuments(),count);
});

test('M5: cookie alterada, downgrade de firma y CSRF ajeno no pasan la frontera pública',async()=>{
  const tampered=admin.cookie.slice(0,-1)+(admin.cookie.endsWith('a')?'b':'a');
  assert.equal((await call('/api/v1/users',{cookie:tampered})).status,401);
  const provider=await SecretProvider.local();
  const sid=provider.readSession(customer.cookie.slice('sid='.length)).sid;
  assert.equal((await call('/api/v1/me/orders/'+(await db.collection('orders').findOne({}))._id,{cookie:'sid='+sid})).status,401);
  const altered=await call('/api/v1/order-quotes',{...customer,csrf:customer.csrf+'x',method:'POST',body:{}});
  assert.equal(altered.status,403);
  const expired='sid='+provider.signSession(sid,new Date(Date.now()-10000));
  assert.equal((await call('/api/v1/me/orders/'+new ObjectId(),{cookie:expired})).status,401);
});

test('M5: destino privado verifica contexto, cabeceras y correlación antes del negocio',async()=>{
  const provider=await SecretProvider.local(),account=await db.collection('users').findOne({role:'administrator'}),requestId=randomUUID();
  const signature=provider.contextHeaders({target:'clients',method:'GET',pathname:'/api/v1/users',cookie:admin.cookie,user:account,requestId});
  const headers={Cookie:admin.cookie,...signature};
  const response=await transport.request('clients','/api/v1/users',{method:'GET',headers,raw:true});
  assert.equal(response.status,200); assert.equal(response.headers.get('X-Request-Id'),requestId);
  const forged=await transport.request('clients','/api/v1/users',{method:'GET',headers:{...headers,'X-User-Role':'owner'},raw:true});
  assert.equal(forged.status,401);
  const replay=await transport.request('clients','/api/v1/users?limit=1',{method:'GET',headers,raw:true});
  assert.equal(replay.status,401);
});

test('M5: sesiones anteriores siguen vigentes hasta su vencimiento sin migrar cuentas',async()=>{
  const user=await db.collection('users').findOne({email:'client@example.test'}),sid=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
  await db.collection('sessions').insertOne({tokenHash:hash(sid),userId:user._id,csrfToken:csrf,expiresAt:new Date(Date.now()+60000)});
  const legacy={cookie:'sid='+sid,csrf};
  const order=await db.collection('orders').findOne({clientId:user._id});
  assert.equal((await call('/api/v1/me/orders/'+order._id,legacy)).status,200);
  const quote=await call('/api/v1/order-quotes',{...legacy,method:'POST',body:{items:[{productId:stableId('html:3').toHexString(),quantity:1}],deliveryMethod:'pickup',branchId:stableId('branch:recoleta').toHexString()}});
  assert.equal(quote.status,200,JSON.stringify(quote.body));
});

let kitchenOrder;
test('M6: resumen compuesto conserva propiedad y agrega imágenes y pago sin exponer contactos',async()=>{
  const original=await db.collection('orders').findOne({clientId:(await db.collection('users').findOne({email:'client@example.test'}))._id});
  kitchenOrder={...original,_id:new ObjectId(),number:'M6-'+randomUUID(),status:'payment_confirmed',receivedAt:new Date(),contact:{...original.contact,email:'PRIVATE_CUSTOMER_EMAIL@example.test',phone:'PRIVATE_CUSTOMER_PHONE'}};
  delete kitchenOrder.cancellation;
  await db.collection('orders').insertOne(kitchenOrder);
  await db.collection('payments').insertOne({_id:new ObjectId(),orderId:kitchenOrder._id,status:'approved',provider:'test',createdAt:new Date()});
  const query='query($id:ID!){orderSummary(orderId:$id){id status items{name imageUrl} delivery{method addressSummary} payment{status provider}}}';
  for(const account of [customer,admin]) {
    const response=await privateQuery(query,{cookie:account.cookie,variables:{id:kitchenOrder._id.toHexString()}});
    assert.equal(response.body.errors,undefined,JSON.stringify(response.body));
    assert.equal(response.body.data.orderSummary.payment.status,'approved');assert.ok(response.body.data.orderSummary.items[0].imageUrl);
    assert.ok(!JSON.stringify(response.body).includes('PRIVATE_CUSTOMER'));
  }
  const other=await login('other');
  const denied=await privateQuery(query,{cookie:other.cookie,variables:{id:kitchenOrder._id.toHexString()}});
  assert.equal(denied.body.errors[0].extensions.status,404);
});

test('M6: cocina limita rol, sucursal y paginación; los reportes conservan acceso gerencial',async()=>{
  const query='query($branch:ID!){kitchenQueue(branchId:$branch,limit:2){data{orderId customerName items{name quantity tags}} meta{limit total}}}';
  const response=await privateQuery(query,{cookie:admin.cookie,variables:{branch:kitchenOrder.delivery.branchId.toHexString()}});
  assert.equal(response.body.errors,undefined,JSON.stringify(response.body));assert.ok(response.body.data.kitchenQueue.data.some(row=>row.orderId===kitchenOrder._id.toHexString()));
  const denied=await privateQuery(query,{cookie:customer.cookie,variables:{branch:kitchenOrder.delivery.branchId.toHexString()}});
  assert.equal(denied.body.errors[0].extensions.status,403);
  const limited=await privateQuery('{kitchenQueue(limit:31){meta{total}}}',{cookie:admin.cookie});assert.equal(limited.body.errors[0].extensions.status,422);
  const none=await privateQuery(query,{cookie:admin.cookie,variables:{branch:new ObjectId().toHexString()}});assert.equal(none.body.data.kitchenQueue.data.length,0);
  const original=await db.collection('users').findOne({role:'administrator'});
  await db.collection('users').insertOne({...original,_id:new ObjectId(),role:'owner',email:'m6-owner@example.test'});
  const owner=await login('m6-owner');
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago'}).format(new Date());
  const report=`{salesReport(from:"${today}",to:"${today}"){summary{validSalesCount collectedTotal} recentSales{saleId orderId total settledAt}}}`;
  for(let index=0;index<20;index++) {
    const result=await privateQuery(report,{cookie:owner.cookie});assert.equal(result.body.errors,undefined,JSON.stringify(result.body));assert.equal(result.body.data.salesReport.recentSales.length,1);
  }
  const exhausted=await privateQuery(report,{cookie:owner.cookie});assert.equal(exhausted.body.errors[0].extensions.status,429);
  const forbidden=await privateQuery(report,{cookie:customer.cookie});assert.equal(forbidden.body.errors[0].extensions.status,403);
});

test('M6: rutas privadas rechazan clave estática y reutilización de JWT de lectura para escritura',async()=>{
  const old=await privateFetch('entry','inventory','https://127.0.0.1:4202/api/v1/products',{headers:{'X-Sandwich-Caller':'entry','X-Sandwich-Service-Key':'legacy-key'}});assert.equal(old.status,401);
  const token=(await serviceCredentials('entry')).issue('inventory','/api/v1/products','GET');
  const changed=await privateFetch('entry','inventory','https://127.0.0.1:4202/api/v1/products',{method:'POST',headers:{'Content-Type':'application/json','X-Sandwich-Caller':'entry','X-Sandwich-Service-Authorization':'Bearer '+token},body:'{}'});assert.equal(changed.status,401);
});

async function readEvent(reader,type='kitchen') {
  let buffer='';const deadline=Date.now()+5000;
  while(Date.now()<deadline) {
    let timer;
    const next=await Promise.race([reader.read(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('La transmisión no entregó el evento esperado.')),5000);})]).finally(()=>clearTimeout(timer));
    if(next.done) break;buffer+=new TextDecoder().decode(next.value);
    for(let split;(split=buffer.indexOf('\n\n'))>=0;) {
      const block=buffer.slice(0,split);buffer=buffer.slice(split+2);
      if(block.includes('event: '+type)) return {id:block.match(/^id: (.*)$/m)?.[1],data:JSON.parse(block.match(/^data: (.*)$/m)[1])};
    }
  }
  assert.fail('La transmisión terminó antes del evento.');
}
test('M6: transmisión de cocina reanuda eventos por identificador y cierra al revocar la sesión',async()=>{
  const dispatcher=await login('dispatch'),keys={};
  const payments=createTransport({actor:'payments',keys,urls:systemUrls(4200)}),orders=createTransport({actor:'orders',keys,urls:systemUrls(4200)});
  const prior=(await db.collection('dispatchCounters').findOne({_id:'events'}))?.sequence || 0;
  await payments.rpc('dispatch','/internal/events',{_id:new ObjectId(),source:'payments',type:'payments.approved',targets:['dispatch'],data:{orderId:kitchenOrder._id}});
  const connect=async(last)=>{
    const controller=new AbortController();
    const response=await fetch(origin+'/api/v1/kitchen-events?branchId='+kitchenOrder.delivery.branchId,{headers:{Cookie:dispatcher.cookie,'Last-Event-Id':String(last)},signal:controller.signal});
    assert.equal(response.status,200);assert.ok(response.headers.get('Content-Type').startsWith('text/event-stream'));
    return {controller,reader:response.body.getReader()};
  };
  assert.equal((await call('/api/v1/kitchen-events',customer)).status,403);
  const first=await connect(prior);
  let event;
  try {event=await readEvent(first.reader);if(event.data.type==='RESET') event=await readEvent(first.reader);assert.equal(event.data.order_id,kitchenOrder._id.toHexString());assert.equal(event.data.type,'ORDER_PAID');}
  finally {first.controller.abort();await first.reader.cancel().catch(()=>{});}
  await db.collection('orders').updateOne({_id:kitchenOrder._id},{$set:{status:'cancelled'}});
  await orders.rpc('dispatch','/internal/events',{_id:new ObjectId(),source:'orders',type:'orders.cancelled',targets:['dispatch'],data:{orderId:kitchenOrder._id}});
  const second=await connect(event.id);
  const dispatcherUser=await db.collection('users').findOne({email:'dispatch@example.test'});
  try {
    const next=await readEvent(second.reader);assert.equal(next.data.type,'ORDER_CANCELLED');assert.ok(Number(next.id)>Number(event.id));
    await db.collection('users').updateOne({_id:dispatcherUser._id},{$set:{active:false}});
    assert.deepEqual((await readEvent(second.reader,'access_revoked')).data,{});
  } finally {second.controller.abort();await second.reader.cancel().catch(()=>{});await db.collection('users').updateOne({_id:dispatcherUser._id},{$set:{active:true}});}
});


test('M8: el navegador consulta por el edge con sesión y CSRF; no puede forzar un pedido ajeno',async()=>{
  const body={query:'query($id:ID!){orderSummary(orderId:$id){id status items{name imageUrl} payment{status}}}',variables:{id:kitchenOrder._id.toHexString()}};
  assert.equal((await call('/graphql',{method:'POST',body})).status,401);
  assert.equal((await call('/graphql',{method:'POST',cookie:customer.cookie,body})).status,403);
  const own=await call('/graphql',{...customer,method:'POST',body});assert.equal(own.status,200);assert.equal(own.body.errors,undefined,JSON.stringify(own.body));assert.equal(own.body.data.orderSummary.id,body.variables.id);
  const other=await login('other');const denied=await call('/graphql',{...other,method:'POST',body});assert.equal(denied.body.data.orderSummary,null);assert.equal(denied.body.errors[0].extensions.status,404);
  const unsigned=await transport.request('graphql','/graphql',{method:'POST',raw:true,headers:{'Content-Type':'application/json',Cookie:customer.cookie},body:JSON.stringify(body)});assert.equal(unsigned.status,401);
});
test('M8: el resumen sigue disponible con fallos simultáneos de inventario y pagos',async()=>{
  const body={query:'query($id:ID!){orderSummary(orderId:$id){id items{name imageUrl unitPrice} totals{total} payment{status}}}',variables:{id:kitchenOrder._id.toHexString()}};
  await cluster.stopSystem('inventory');await cluster.stopSystem('payments');
  try {
    const result=await call('/graphql',{...customer,method:'POST',body});assert.equal(result.status,200,JSON.stringify(result.body));assert.ok(result.body.data.orderSummary);assert.equal(result.body.data.orderSummary.items[0].imageUrl,null);assert.equal(result.body.data.orderSummary.items[0].name,kitchenOrder.items[0].name);assert.equal(result.body.data.orderSummary.payment.status,'pending_confirmation');assert.equal(result.body.errors.length,2);
  } finally {await cluster.restart('inventory');await cluster.restart('payments');}
});

test('M9: reporting rechaza lectura de pedidos, eventos falsificados y acceso de cajeros',async()=>{
  const reporter=createTransport({actor:'reporting',keys:{},urls:systemUrls(4200)});
  await assert.rejects(reporter.rpc('orders','/internal/repository',{collection:'orders',method:'find',args:[{}]}),{status:403});
  const fake=createTransport({actor:'clients',keys:{},urls:systemUrls(4200)});
  await assert.rejects(fake.rpc('reporting','/internal/events',{type:'payments.approved',source:'clients',targets:['reporting'],data:{}}),{status:403});
  for(const role of ['client','cashier','dispatch']) {
    const user=await login(role),date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago'}).format(new Date());
    assert.equal((await call(`/api/v1/sales-reports?from=${date}&to=${date}`,user)).status,403);
    assert.equal((await call(`/api/v1/orders/${kitchenOrder._id}/cancellation`,user)).status,403);
  }
  const detail=await call(`/api/v1/orders/${kitchenOrder._id}/cancellation`,admin);assert.equal(detail.status,200);
  assert.ok(!JSON.stringify(await db.collection('reportingSales').find({}).toArray()).includes('PRIVATE_CUSTOMER'));
});

test('M9: reportes REST y GraphQL siguen disponibles con pedidos y pagos detenidos',async()=>{
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago'}).format(new Date());
  await cluster.stopSystem('orders');await cluster.stopSystem('payments');
  try {
    const result=await call(`/api/v1/sales-reports?from=${date}&to=${date}`,admin);assert.equal(result.status,200);assert.equal(result.body.data.summary.collectedTotal,13000);
    const bff=await call('/graphql',{...admin,method:'POST',body:{query:`{salesReport(from:"${date}",to:"${date}"){summary{collectedTotal commercialSalesTotal averageValidSale} series{bucket amount} documentsLimited}}`}});
    assert.equal(bff.body.errors,undefined,JSON.stringify(bff.body));assert.equal(bff.body.data.salesReport.summary.collectedTotal,13000);
  } finally {await cluster.restart('orders');await cluster.restart('payments');}
});

test('M9: outbox recupera reporting tras una caída sin duplicar la venta',async()=>{
  const sale=await db.collection('sales').findOne({}),order=await db.collection('orders').findOne({_id:sale.orderId});
  const payments=createTransport({actor:'payments',keys:{},urls:systemUrls(4200)}),context={system:'payments',db:remoteDatabase('payments',payments)};
  const resource=new ObjectId();await cluster.stopSystem('reporting');
  await enqueueEvent(context,'payments.approved',resource,{orderId:order._id,saleId:sale._id,sale:saleSnapshot(sale,order)});
  await waitFor(async()=>await db.collection('payments_integrationOutbox').findOne({resourceId:resource,target:'reporting',status:'retry'}));
  await cluster.restart('reporting');
  await waitFor(async()=>await db.collection('payments_integrationOutbox').findOne({resourceId:resource,target:'reporting',status:'delivered'}));
  assert.equal(await db.collection('reportingSales').countDocuments({saleId:sale._id.toHexString()}),1);
  const summary=await db.collection('daily_sales_summary').findOne({kind:'day'});assert.equal(summary.collectedTotal,13000);assert.equal(summary.salesCount,0);
});

test('Sesiones: cliente y administrador cierran sesión a través del gateway sin reutilizar la cookie anterior',async()=>{
  for(const role of ['client','administrator']) {
    const first=await login(role),otherBrowser=await login(role);
    const sid=(await SecretProvider.local()).readSession(first.cookie.slice(first.cookie.indexOf('=')+1));
    const rejected=await call('/api/v1/session',{...first,csrf:'invalid-csrf',method:'DELETE',body:{}});
    assert.equal(rejected.status,403);assert.equal(rejected.body.error.code,'CSRF_INVALID');
    assert.equal((await call('/api/v1/session',first)).body.data.authenticated,true);
    const loggedOut=await call('/api/v1/session',{...first,method:'DELETE',body:{}});
    assert.equal(loggedOut.status,200,JSON.stringify(loggedOut.body));assert.equal(loggedOut.body.data.authenticated,false);assert.equal(loggedOut.body.data.user,null);
    assert.ok(loggedOut.cookie);assert.notEqual(loggedOut.cookie,first.cookie);assert.notEqual(loggedOut.body.data.csrfToken,first.csrf);
    assert.equal(await db.collection('sessions').countDocuments({tokenHash:hash(sid.sid)}),0);
    assert.equal((await call('/api/v1/session',{cookie:loggedOut.cookie})).body.data.authenticated,false);
    assert.equal((await call('/api/v1/session',first)).body.data.authenticated,false);
    assert.equal((await call('/api/v1/session',otherBrowser)).body.data.user.role,role);
    const stale=await call('/api/v1/me/profile',{...first,method:'PUT',body:{name:'Cambio bloqueado tras cerrar sesión'}});assert.equal(stale.status,401);
    const again=await call('/api/v1/session',{cookie:loggedOut.cookie,csrf:loggedOut.body.data.csrfToken,method:'DELETE',body:{}});assert.equal(again.status,200);
    assert.equal((await call('/api/v1/session',{...otherBrowser,method:'DELETE',body:{}})).status,200);
  }
});

test('Sesiones: api.js inicia y cierra sesión con la cookie y el CSRF renovados',async()=>{
  let cookie='',deleteStatus;
  const window={};
  const browserFetch=async(pathname,options)=>{
    const response=await fetch(new URL(pathname,origin),{...options,headers:{...options.headers,Origin:origin,...(cookie?{Cookie:cookie}:{})}});
    const newCookie=response.headers.getSetCookie()[0]?.split(';')[0];if(newCookie) cookie=newCookie;
    if(options.method==='DELETE') deleteStatus=response.status;
    return response;
  };
  vm.runInNewContext(await fs.readFile(path.join(root,'frontend/compartido/api.js'),'utf8'),{window,fetch:browserFetch,AbortSignal,URLSearchParams});
  await window.SandwichApi.login({email:'client@example.test',password:'Only-Test-Password-2026!'});
  assert.equal((await window.SandwichApi.session()).authenticated,true);
  const previous=cookie,result=await window.SandwichApi.logout();
  assert.equal(deleteStatus,200);assert.equal(result.data.authenticated,false);assert.notEqual(cookie,previous);
  assert.equal((await window.SandwichApi.session()).authenticated,false);
});

test('Correo: registro, consulta, reenvío y confirmación atraviesan gateway y clientes privados',async()=>{
  const initial=await call('/api/v1/session'),guest={cookie:initial.cookie,csrf:initial.body.data.csrfToken};
  const email='email-flow@example.test';
  const signup={run:'33333333-3',name:'Prueba de correo',birthDate:'2000-01-01',sex:'not_specified',email,password:'Only-Test-Password-2026!',phone:'912345678',address:{street:'Calle de prueba 123',commune:'Recoleta',province:'Santiago',region:'Metropolitana'}};
  const created=await call('/api/v1/clients',{...guest,method:'POST',body:signup});assert.equal(created.status,201,JSON.stringify(created.body));
  const handle=created.body.data.verification.requestId,path='/api/v1/email-verification-requests/'+handle;
  assert.equal(created.body.data.verification.deliveryStatus,'waiting_configuration');
  assert.equal((await call(path,guest)).body.data.deliveryStatus,'waiting_configuration');
  assert.equal((await call(path+'/resend',{...guest,method:'POST',body:{}})).status,429);
  const user=await db.collection('users').findOne({email}),record=await db.collection('emailVerificationRequests').findOne({_id:user._id});
  // Doble de entrega: no se contacta Gmail desde la prueba de procesos.
  const code='654321',codeHash=createHmac('sha256',Buffer.from(emailEncryptionKey,'hex')).update(`${record._id}:${record.generation}:${code}`).digest('hex');
  await db.collection('emailVerificationRequests').updateOne({_id:record._id},{$set:{codeHash,deliveryStatus:'sent',codeExpiresAt:new Date(Date.now()+600000)}});
  const confirmed=await call(path+'/confirmation',{...guest,method:'POST',body:{code}});assert.equal(confirmed.status,200,JSON.stringify(confirmed.body));assert.equal(confirmed.body.data.emailVerified,true);
  assert.equal((await call(path+'/confirmation',{...guest,method:'POST',body:{code}})).status,410);
  const signed=await call('/api/v1/session',{...guest,method:'POST',body:{email,password:signup.password}});assert.equal(signed.status,200);
});

test('Coordenadas: perfil, local seleccionado, cotización y pedido atraviesan los procesos privados',async()=>{
  const session=(await call('/api/v1/session',customer)).body.data;
  const catalog=(await call('/api/v1/catalog-context')).body.data;
  const branch=catalog.branches.find(value=>value.slug==='recoleta');assert.ok(Number.isFinite(branch.latitude));assert.ok(Number.isFinite(branch.longitude));
  const coordinates={latitude:branch.latitude+(1/6371)*180/Math.PI,longitude:branch.longitude,confirmed:true,source:'manual'};
  const profile=await call('/api/v1/me/profile',{...customer,method:'PUT',body:{name:session.user.name,address:{...session.user.address,coordinates}}});assert.equal(profile.status,200,JSON.stringify(profile.body));
  assert.equal(profile.body.data.user.address.coordinates.latitude,coordinates.latitude);
  const product=await db.collection('products').findOne({visible:true,available:true});
  const input={items:[{productId:product._id.toHexString(),quantity:1}],deliveryMethod:'delivery',addressSource:'account',branchId:branch.id};
  const quote=await call('/api/v1/order-quotes',{...customer,method:'POST',body:input});assert.equal(quote.status,200,JSON.stringify(quote.body));assert.equal(quote.body.data.delivery.distanceKm,1);assert.equal(quote.body.data.delivery.locationBasis,'customer_coordinates');
  const order=await call('/api/v1/orders',{...customer,method:'POST',key:randomUUID(),body:{quoteId:quote.body.data.quoteId}});assert.equal(order.status,201,JSON.stringify(order.body));assert.equal(order.body.data.order.delivery.branchId,branch.id);
  const far=await call('/api/v1/order-quotes',{...customer,method:'POST',body:{...input,addressSource:'custom',deliveryAddress:{...session.user.address,coordinates:{...coordinates,latitude:branch.latitude+.1}}}});assert.equal(far.status,422);assert.equal(far.body.error.code,'OUTSIDE_DELIVERY_AREA');
});

test('Geoapify: validación, perfil y pedido usan contrato privado con identidad y transacción',async()=>{
  const session=(await call('/api/v1/session',customer)).body.data;
  const {coordinates,validationId,validationConfirmed,validationLabel,...address}=session.user.address;
  const found=await call('/api/v1/address-validations',{...customer,method:'POST',body:{address}});assert.equal(found.status,200,JSON.stringify(found.body));
  assert.equal(found.body.data.candidates[0].latitude,undefined);
  const proof={...address,validationId:found.body.data.candidates[0].validationId,validationConfirmed:true};
  const profile=await call('/api/v1/me/profile',{...customer,method:'PUT',body:{name:session.user.name,address:proof}});assert.equal(profile.status,200,JSON.stringify(profile.body));assert.equal(profile.body.data.user.address.coordinates.source,'geoapify');
  const branch=stableId('branch:recoleta'),product=await db.collection('products').findOne({visible:true,available:true});
  const quoted=await call('/api/v1/order-quotes',{...customer,method:'POST',body:{items:[{productId:product._id.toHexString(),quantity:1}],deliveryMethod:'delivery',addressSource:'account',branchId:branch.toHexString()}});assert.equal(quoted.status,200,JSON.stringify(quoted.body));assert.equal(quoted.body.data.delivery.locationBasis,'geoapify');
  const ordered=await call('/api/v1/orders',{...customer,method:'POST',key:randomUUID(),body:{quoteId:quoted.body.data.quoteId}});assert.equal(ordered.status,201,JSON.stringify(ordered.body));
  assert.equal(ordered.body.data.order.delivery.coordinates.latitude,-33.42761);
  const denied=await call('/api/v1/address-validations',{...admin,method:'POST',body:{address}});assert.equal(denied.status,403);
  assert.equal((await call('/internal/address-location',{...customer,method:'POST',body:{address:proof,userId:session.user.id}})).status,403);
});

test('Webpay: abrir formulario con cookie firmada usa identidad privada sin compartir claves de sesión',async()=>{
  const session=(await call('/api/v1/session',customer)).body.data,userId=new ObjectId(session.user.id),orderId=new ObjectId(),paymentId=new ObjectId();
  const providerToken='webpay-only-test-token-not-real',iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(emailEncryptionKey,'hex'),iv);
  const encrypted=Buffer.concat([cipher.update(providerToken,'utf8'),cipher.final()]);
  const encryptedProviderToken=[iv,cipher.getAuthTag(),encrypted].map(value=>value.toString('base64')).join('.');
  await db.collection('orders').insertOne({_id:orderId,clientId:userId,status:'pending_payment',paymentExpiresAt:new Date(Date.now()+900000)});
  await db.collection('payments').insertOne({_id:paymentId,orderId,clientId:userId,provider:'webpay_integration',status:'pending',active:true,encryptedProviderToken,providerTokenHash:hash(providerToken),gatewayUrl:'https://webpay3gint.transbank.cl/webpayserver/initTransaction',lastReconciledAt:new Date(Date.now()+3600000)});
  const path='/integrations/webpay/'+paymentId.toHexString();
  const open=identity=>fetch(origin+path,{headers:identity?.cookie?{Cookie:identity.cookie}:{}});
  const opened=await open(customer);assert.equal(opened.status,200,await opened.clone().text());const html=await opened.text();assert.match(html,/Abrir Webpay de prueba/);assert.ok(html.includes(providerToken));assert.ok(!html.includes(encryptedProviderToken));
  assert.equal(opened.headers.get('cache-control'),'no-store');
  assert.equal((await open()).status,401);assert.equal((await open(admin)).status,403);
  assert.equal((await open({cookie:customer.cookie+'altered'})).status,401);
  await db.collection('payments').updateOne({_id:paymentId},{$set:{clientId:new ObjectId()}});assert.equal((await open(customer)).status,404);
  await db.collection('payments').updateOne({_id:paymentId},{$set:{clientId:userId}});
  await db.collection('orders').updateOne({_id:orderId},{$set:{paymentExpiresAt:new Date(0)}});assert.equal((await open(customer)).status,409);
  await db.collection('orders').updateOne({_id:orderId},{$set:{paymentExpiresAt:new Date(Date.now()+900000),status:'payment_confirmed'}});assert.equal((await open(customer)).status,409);
  await db.collection('users').updateOne({_id:userId},{$set:{active:false}});assert.equal((await open(customer)).status,403);await db.collection('users').updateOne({_id:userId},{$set:{active:true}});
  await db.collection('payments').deleteOne({_id:paymentId});await db.collection('orders').deleteOne({_id:orderId});
});

test('Webpay: reintento verificado atraviesa gateway y pagos privados con una sola operación activa',async()=>{
  const session=(await call('/api/v1/session',customer)).body.data,userId=new ObjectId(session.user.id),orderId=new ObjectId(),paymentId=new ObjectId(),oldKey=randomUUID(),newKey=randomUUID();
  const token='retry-only-test-token',iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(emailEncryptionKey,'hex'),iv);
  const encrypted=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]),encryptedProviderToken=[iv,cipher.getAuthTag(),encrypted].map(value=>value.toString('base64')).join('.');
  const body={orderId:orderId.toHexString(),paymentMethod:'webpay'};
  await db.collection('orders').insertOne({_id:orderId,clientId:userId,status:'pending_payment',number:'PED-RETRY-PRIVATE',amounts:{total:6500,currency:'CLP'},paymentExpiresAt:new Date(Date.now()+900000)});
  await db.collection('payments').insertOne({_id:paymentId,orderId,clientId:userId,provider:'webpay_integration',providerReference:paymentId.toHexString(),amount:6500,currency:'CLP',status:'pending',active:true,verificationPending:false,retryFixture:true,encryptedProviderToken,providerTokenHash:hash(token),gatewayOpenedAt:new Date(),createdAt:new Date(),lastReconciledAt:new Date(Date.now()+3600000),action:{type:'redirect',url:origin+'/integrations/webpay/'+paymentId}});
  await db.collection('idempotency').insertOne({actor:userId.toHexString(),service:'S08',key:oldKey,digest:fingerprint(body),response:{status:201,data:{payment:{id:paymentId.toHexString()},action:{type:'redirect',url:origin+'/integrations/webpay/'+paymentId}}},expiresAt:new Date(Date.now()+3600000)});
  const closed=await call('/api/v1/payments',{...customer,method:'POST',key:oldKey,body});assert.equal(closed.status,409,JSON.stringify(closed.body));assert.equal(closed.body.error.code,'PAYMENT_ATTEMPT_CLOSED');
  const retried=await call('/api/v1/payments',{...customer,method:'POST',key:newKey,body});assert.equal(retried.status,201,JSON.stringify(retried.body));assert.notEqual(retried.body.data.payment.id,paymentId.toHexString());assert.equal(retried.body.data.payment.orderId,orderId.toHexString());assert.equal(await db.collection('payments').countDocuments({orderId,active:true}),1);
  await db.collection('payments').deleteMany({orderId});await db.collection('orders').deleteOne({_id:orderId});await db.collection('idempotency').deleteMany({actor:userId.toHexString(),service:'S08',key:{$in:[oldKey,newKey]}});
});

test('Auditoría: clientes administrativos atraviesan gateway y clientes privados sin elevar permisos',async()=>{
  const body={name:'Cliente creado en el local',email:'admin-created-client@example.test',run:'444444444',birthDate:'2000-01-01',sex:'not_specified',phone:'912345678',active:true,address:{street:'Calle de prueba 123',commune:'Recoleta',province:'Santiago',region:'Metropolitana'}};
  const denied=await call('/api/v1/admin/clients',{...customer,method:'POST',body});assert.equal(denied.status,403);
  const created=await call('/api/v1/admin/clients',{...admin,method:'POST',body});assert.equal(created.status,201,JSON.stringify(created.body));const id=created.body.data.client.id;
  const listed=await call('/api/v1/admin/clients?q=creado&limit=1',admin);assert.equal(listed.status,200,JSON.stringify(listed.body));assert.equal(listed.body.data[0].id,id);assert.equal(listed.body.data[0].address,undefined);
  const detail=await call('/api/v1/admin/clients/'+id,admin);assert.equal(detail.status,200);assert.equal(detail.body.data.client.phone,'+56912345678');assert.ok(!JSON.stringify(detail.body).includes('passwordHash'));
  const edited=await call('/api/v1/admin/clients/'+id,{...admin,method:'PUT',body:{...body,name:'Cliente editado en el local'}});assert.equal(edited.status,200,JSON.stringify(edited.body));
  assert.equal(await db.collection('clients_auditEvents').countDocuments({resourceId:new ObjectId(id),service:{$in:['A13','A14']}}),2);
  await waitFor(async()=>Boolean(await db.collection('jobs').findOne({type:'activate_client',resourceId:new ObjectId(id)})));
});

test('Auditoría: completar entrega conserva departamento, notifica cocina y cierra preparación entre procesos',async()=>{
  const dispatcher=await login('dispatch'),_id=new ObjectId(),user=await db.collection('users').findOne({role:'client'}),today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago'}).format(new Date());
  await db.collection('orders').insertOne({_id,number:'AUDIT-'+_id,clientId:user._id,status:'payment_confirmed',receivedAt:new Date(),contact:{name:'Cliente sintético',phone:'+56912345678'},delivery:{method:'delivery',branchId:stableId('branch:recoleta'),address:{street:'Calle de prueba 123',apartment:'Depto 501',commune:'Recoleta'}},items:[{productId:stableId('html:3'),name:'Producto',quantity:1}]});
  const note=await call(`/api/v1/orders/${_id}/dispatch-note`,dispatcher);assert.equal(note.status,200,JSON.stringify(note.body));assert.match(note.body.data.delivery.destinationSummary,/Depto 501/);
  assert.equal((await call(`/api/v1/orders/${_id}/delivery-completion`,{...customer,method:'PUT',body:{}})).status,403);
  const closed=await call(`/api/v1/orders/${_id}/delivery-completion`,{...dispatcher,method:'PUT',body:{}});assert.equal(closed.status,200,JSON.stringify(closed.body));
  const repeated=await call(`/api/v1/orders/${_id}/delivery-completion`,{...admin,method:'PUT',body:{}});assert.equal(repeated.status,200);assert.equal(repeated.body.data.deliveredAt,closed.body.data.deliveredAt);
  const queue=await call('/api/v1/dispatch-orders?date='+today,dispatcher);assert.equal(queue.status,200);assert.ok(!queue.body.data.some(order=>order.orderId===String(_id)));
  await waitFor(async()=>Boolean(await db.collection('dispatchEvents').findOne({orderId:_id,type:'ORDER_DELIVERED'})));
  assert.equal((await db.collection('dispatchQueue').findOne({orderId:_id})).eligible,false);
  assert.equal(await db.collection('orders_auditEvents').countDocuments({resourceId:_id,service:'C10'}),1);
  const paymentTransport=createTransport({actor:'payments',keys:{},urls:systemUrls(4200)});
  const projected=await paymentTransport.rpc('orders','/internal/repository',{collection:'orders',method:'findOne',args:[{_id}]});assert.ok(projected.delivery.deliveredAt);assert.equal(projected.delivery.address,undefined);assert.equal(projected.contact,undefined);
});

test('Pagos: el proceso privado recupera inicios pendientes y cierra pedidos que ya terminaron', async () => {
  const userId = new ObjectId((await call('/api/v1/session', customer)).body.data.user.id);
  const orderId = new ObjectId(), paymentId = new ObjectId();
  await db.collection('orders').insertOne({ _id: orderId, number: 'RECOVERY-' + orderId, clientId: userId, status: 'pending_payment', paymentExpiresAt: new Date(Date.now() + 900000), amounts: { total: 6500, currency: 'CLP' } });
  await db.collection('payments').insertOne({ _id: paymentId, orderId, clientId: userId, provider: 'configured_adapter', active: true, status: 'pending', verificationPending: true, amount: 6500, currency: 'CLP', startState: 'retryable', startAttempts: 1, startRecoveryMode: 'idempotent', startRetryAt: new Date(0), createdAt: new Date() });
  await waitFor(async () => (await db.collection('payments').findOne({ _id: paymentId }))?.startState === 'ready');
  const response = await call('/api/v1/payments', { ...customer, method: 'POST', key: randomUUID(), body: { orderId: orderId.toHexString(), paymentMethod: 'webpay' } });
  assert.equal(response.status, 200, JSON.stringify(response.body)); assert.equal(response.body.data.payment.id, paymentId.toHexString()); assert.equal(response.body.data.action.url, 'https://example.test/pay');
  assert.equal(await db.collection('payments').countDocuments({ orderId }), 1);
  assert.equal((await db.collection('payments').findOne({ _id: paymentId })).startAttempts, 2);
  const closedOrder = new ObjectId(), closedPayment = new ObjectId();
  await db.collection('orders').insertOne({ _id: closedOrder, number: 'CLOSED-' + closedOrder, clientId: userId, status: 'cancelled' });
  await db.collection('payments').insertOne({ _id: closedPayment, orderId: closedOrder, clientId: userId, provider: 'configured_adapter', active: true, status: 'pending', verificationPending: true, startState: 'uncertain', startRecoveryMode: 'manual' });
  await waitFor(async () => (await db.collection('payments').findOne({ _id: closedPayment }))?.active === false);
  assert.equal((await db.collection('payments').findOne({ _id: closedPayment })).startState, 'closed');
  assert.equal(await db.collection('sales').countDocuments({ orderId: { $in: [orderId, closedOrder] } }), 0);
});

test('M10: health refleja dependencias caídas sin revelar infraestructura y stop conserva MongoDB',async()=>{
  const ready=await fetch(origin+'/health');assert.equal(ready.status,200);assert.equal((await ready.json()).status,'ready');
  await cluster.stopSystem('reporting');await new Promise(resolve=>setTimeout(resolve,2100));
  const response=await fetch(origin+'/health'),body=await response.json();assert.equal(response.status,503);assert.equal(body.status,'degraded');assert.deepEqual(Object.keys(body).sort(),['requestId','status']);
  await cluster.restart('reporting');await new Promise(resolve=>setTimeout(resolve,2100));assert.equal((await fetch(origin+'/health')).status,200);
  const count=await db.collection('users').countDocuments();
  const closed=await promisify(execFile)(process.execPath,[path.join(root,'scripts/stop-systems.js')],{cwd:root,env:{...process.env,PORT:'4300',APP_ORIGIN:origin},timeout:65000,windowsHide:true});
  assert.match(closed.stdout,/Servicios detenidos/);assert.equal(await db.collection('users').countDocuments(),count);
});
