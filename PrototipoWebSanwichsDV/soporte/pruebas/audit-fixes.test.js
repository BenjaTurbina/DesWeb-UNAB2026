// Comprueba las correcciones de acceso, cuentas y operaciones usando datos temporales.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { DateTime } from 'luxon';
import { connectDatabase, createIndexes } from '../../backend/db.js';
import { createApp } from '../../backend/app.js';
import { config } from '../../backend/config.js';
import { hashPassword, hash } from '../../backend/lib/security.js';
import { ApiError } from '../../backend/lib/errors.js';
import { startEnrollment, finishEnrollment } from '../../backend/account/cards.js';
import { prepareAccountEmail } from '../../backend/systems/account-mail.js';
import { purgeClosedOrderAddresses } from '../../backend/privacy/retention.js';
import confirmarPago from '../../backend/services/interno/s13-confirmar-pago.js';
import { createTransport, pack } from '../../backend/systems/transport.js';
import { remoteClient } from '../../backend/systems/repository.js';
import { withCheckoutProducts } from '../../backend/domain/checkout-queue.js';

process.env.ACCOUNT_EMAIL_DELIVERY_ENABLED = 'false';
process.env.RECEIPT_EMAIL_DELIVERY_ENABLED = 'false';
const database = `sandwichdv_test_audit_${randomUUID().replaceAll('-', '')}`, password = 'Only-Audit-Regression-2026!';
let db, client, app, admin, dispatcher, customer;
async function identity(role) {
  const user = { _id: new ObjectId(), name: `Cuenta ${role}`, email: `${role}@audit.example.test`, role, active: true, emailVerified: true, activationStatus: 'ready', passwordHash: await hashPassword(password) };
  await db.collection('users').insertOne(user);
  const agent = request.agent(app), session = (await agent.get('/api/v1/session')).body.data;
  const signed = await agent.post('/api/v1/session').set('Origin', config.origin).set('X-CSRF-Token', session.csrfToken).send({ email: user.email, password }).expect(200);
  return { user, agent, mutate(method, path, body = {}) { return agent[method]('/api/v1' + path).set('Origin', config.origin).set('X-CSRF-Token', signed.body.data.csrfToken).send(body); } };
}
before(async () => {
  ({ db, client } = await connectDatabase(database)); await createIndexes(db);
  process.env.INTEGRATION_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  app = createApp({ db, client, rateLimits: false });
  admin = await identity('administrator'); dispatcher = await identity('dispatch'); customer = await identity('client');
});
after(async () => { if (/^sandwichdv_test_audit_[a-f\d]{32}$/.test(db?.databaseName)) await db.dropDatabase(); await client?.close(); });

test('Caja: omite cajeros deshabilitados o con otro rol y confirma una sola venta', async () => {
  const cashiers = [{ _id: new ObjectId(), role: 'cashier', active: false }, { _id: new ObjectId(), role: 'owner', active: true }, { _id: new ObjectId(), role: 'cashier', active: true }];
  for (const user of cashiers) { await db.collection('users').insertOne({ ...user, email: `${user._id}@audit.example.test`, emailVerified: true, activationStatus: 'ready' }); await db.collection('cashRegisters').insertOne({ active: true, cashierId: user._id }); }
  const orderId = new ObjectId(), paymentId = new ObjectId();
  await db.collection('orders').insertOne({ _id: orderId, status: 'pending_payment', items: [{ productId: new ObjectId(), name: 'Producto', quantity: 1, unitPrice: 5000 }], amounts: { total: 5000, currency: 'CLP' } });
  await db.collection('payments').insertOne({ _id: paymentId, orderId, status: 'pending', provider: 'synthetic', providerReference: 'synthetic-reference', amount: 5000, currency: 'CLP' });
  const ctx = { db, client, adapters: { verifyPayment: async () => ({ reference: 'synthetic-reference', status: 'approved', amount: 5000, currency: 'CLP' }) }, req: { params: { paymentId: String(paymentId) }, body: { providerEventId: 'synthetic-event', providerToken: 'synthetic-token' } } };
  const confirmed = await confirmarPago(ctx); assert.equal(confirmed.status, 201); assert.equal(confirmed.data.sale.cashierId, String(cashiers[2]._id));
  await confirmarPago(ctx); assert.equal(await db.collection('sales').countDocuments({ orderId }), 1);
  await db.collection('orders').updateOne({ _id: orderId }, { $set: { 'delivery.deliveredAt': new Date() } });
  assert.equal((await confirmarPago(ctx)).data.preparationAllowed, false);
});

function cardContext() {
  let calls = 0, starts = 0;
  const user = { _id: new ObjectId(), email: `${randomUUID()}@audit.example.test` };
  const ctx = { db, client, user, req: { body: {} }, cards: { configured: () => true, start: async () => ({ token: `synthetic-card-${user._id}-${++starts}`, url: 'https://example.test/enroll' }), finish: async () => { calls++; return { approved: true, reference: 'synthetic-reference', brand: 'Visa', last4: '6623' }; } } };
  return { ctx, calls: () => calls, token: () => `synthetic-card-${user._id}-${starts}` };
}
test('Tarjetas: un resultado incierto permite una inscripción nueva sin repetir el token anterior', async () => {
  const { ctx, token } = cardContext(); await db.collection('users').insertOne(ctx.user); await startEnrollment(ctx); const previousToken = token(); let finishes = 0;
  ctx.cards.finish = async () => { finishes++; throw new ApiError(503, 'CARD_PROVIDER_UNAVAILABLE', 'Fallo sintético'); };
  await assert.rejects(finishEnrollment(ctx, previousToken), { code: 'CARD_PROVIDER_UNAVAILABLE' });
  assert.equal(await finishEnrollment(ctx, previousToken), 'failed'); assert.equal(finishes, 1);
  const next = await startEnrollment(ctx); assert.ok(next.data.action); assert.notEqual(token(), previousToken);
  assert.equal(await db.collection('cardEnrollments').countDocuments({ userId: ctx.user._id, active: true }), 1);
});
test('Tarjetas: callbacks simultáneos confirman una vez y un bloqueo abandonado permite empezar de nuevo', async () => {
  const { ctx, token, calls } = cardContext(); await db.collection('users').insertOne(ctx.user); await startEnrollment(ctx);
  const outcomes = await Promise.allSettled([finishEnrollment(ctx, token()), finishEnrollment(ctx, token())]);
  assert.ok(outcomes.some(value => value.status === 'fulfilled' && value.value === 'completed')); assert.equal(calls(), 1);
  assert.equal(await db.collection('savedPaymentMethods').countDocuments({ userId: ctx.user._id }), 1);
  const second = cardContext(); await db.collection('users').insertOne(second.ctx.user); await startEnrollment(second.ctx);
  await db.collection('cardEnrollments').updateOne({ userId: second.ctx.user._id }, { $set: { status: 'processing', processingUntil: new Date(0) } });
  assert.ok((await startEnrollment(second.ctx)).data.action); assert.equal(second.calls(), 0);
});
test('Tarjetas: fallo local conserva resultado cifrado y recupera sin llamar nuevamente al proveedor', async () => {
  const { ctx, token, calls } = cardContext(); await db.collection('users').insertOne(ctx.user); await startEnrollment(ctx);
  const failing = { ...ctx, db: { collection(name) { const collection = db.collection(name); if (name !== 'savedPaymentMethods') return collection; return { insertOne() { throw new Error('synthetic-write-failure'); } }; } } };
  await assert.rejects(finishEnrollment(failing, token()), /synthetic-write-failure/);
  const record = await db.collection('cardEnrollments').findOne({ userId: ctx.user._id }); assert.ok(record.encryptedResult); assert.ok(!record.encryptedResult.includes('synthetic-reference'));
  assert.equal(await finishEnrollment(ctx, token()), 'completed'); assert.equal(calls(), 1);
});

const clientBody = { name: 'Cliente del local', email: 'new-client@audit.example.test', run: '123456785', birthDate: '2000-01-01', sex: 'not_specified', phone: '912345678', active: true, address: { street: 'Calle sintética 123', apartment: 'Departamento 501', commune: 'Recoleta', province: 'Santiago', region: 'Metropolitana' } };
test('Clientes: alta administrativa, enlace de activación y contraseña elegida por el titular', async () => {
  for (const identity of [customer, dispatcher]) await identity.mutate('post', '/admin/clients', clientBody).expect(403);
  await admin.mutate('post', '/admin/clients', { ...clientBody, role: 'administrator' }).expect(422);
  const created = (await admin.mutate('post', '/admin/clients', clientBody).expect(201)).body.data.client, _id = new ObjectId(created.id);
  const user = await db.collection('users').findOne({ _id }); assert.equal(user.role, 'client'); assert.equal(user.emailVerified, false); assert.equal(user.passwordHash, undefined);
  await admin.mutate('post', '/admin/clients', clientBody).expect(409);
  const listed = await admin.agent.get('/api/v1/admin/clients?q=del%20local').expect(200); assert.equal(listed.body.data.length, 1); assert.ok(!JSON.stringify(listed.body).includes('12345678-5')); assert.equal(listed.body.data[0].address, undefined);
  await customer.agent.get('/api/v1/admin/clients').expect(403); await dispatcher.agent.get(`/api/v1/admin/clients/${created.id}`).expect(403);
  const job = await db.collection('jobs').findOne({ type: 'activate_client', resourceId: _id }); let sent;
  process.env.ACCOUNT_EMAIL_DELIVERY_ENABLED = 'true';
  try { await prepareAccountEmail({ db, client, adapters: { sendEmail: async message => { sent = message; return { status: 'sent' }; } } }, job); }
  finally { process.env.ACCOUNT_EMAIL_DELIVERY_ENABLED = 'false'; }
  assert.equal(sent.to, clientBody.email); const url = new URL(sent.text.match(/https?:\/\/\S+$/)[0]);
  await request(app).post(url.pathname).set('Origin', config.origin).type('form').send({ password }).expect(422);
  assert.equal((await db.collection('users').findOne({ _id })).emailVerified, false);
  await request(app).post(url.pathname).set('Origin', config.origin).type('form').send({ password, passwordConfirmation: password }).expect(200);
  await request(app).post(url.pathname).set('Origin', config.origin).type('form').send({ password, passwordConfirmation: password }).expect(410);
  const ready = await db.collection('users').findOne({ _id }); assert.equal(ready.emailVerified, true); assert.equal(ready.activationStatus, 'ready'); assert.match(ready.passwordHash, /^\$argon2id\$/);
  const detail = await admin.agent.get(`/api/v1/admin/clients/${created.id}`).expect(200); assert.equal(detail.body.data.client.address.apartment, 'Departamento 501'); assert.ok(!JSON.stringify(detail.body).includes('passwordHash'));
  await admin.mutate('post', `/admin/clients/${created.id}/activation`).expect(409);
});
test('Clientes: cambiar correo revoca sesiones y vuelve a exigir verificación, sin cambiar el rol', async () => {
  const user = await db.collection('users').findOne({ email: clientBody.email });
  await db.collection('jobs').updateOne({ type: 'activate_client', resourceId: user._id }, { $set: { createdAt: new Date(0) } });
  await db.collection('sessions').insertOne({ userId: user._id, tokenHash: hash(randomUUID()), expiresAt: new Date(Date.now() + 60000) });
  await admin.mutate('put', `/admin/clients/${user._id}`, { ...clientBody, email: 'changed@audit.example.test', role: 'administrator' }).expect(422);
  const updated = await admin.mutate('put', `/admin/clients/${user._id}`, { ...clientBody, email: 'changed@audit.example.test' }).expect(200);
  assert.equal(updated.body.data.client.emailVerified, false); assert.equal(updated.body.data.client.role, 'client'); assert.equal(await db.collection('sessions').countDocuments({ userId: user._id }), 0);
  await admin.mutate('post', `/admin/clients/${user._id}/activation`).expect(429);
  await admin.mutate('put', `/admin/clients/${admin.user._id}`, clientBody).expect(404);
});
test('Despacho: departamento visible, cierre idempotente autorizado y retención desde la entrega real', async () => {
  const _id = new ObjectId(), order = { _id, clientId: customer.user._id, number: 'AUDIT-DELIVERY', status: 'payment_confirmed', receivedAt: new Date(), contact: { name: 'Prueba', phone: '+56912345678' }, delivery: { method: 'delivery', branchId: new ObjectId(), address: { ...clientBody.address, notes: 'NOTA_PRIVADA_NO_PUBLICAR' } }, items: [{ productId: new ObjectId(), name: 'Producto', quantity: 1 }] };
  await db.collection('orders').insertOne(order);
  const note = (await dispatcher.agent.get(`/api/v1/orders/${_id}/dispatch-note`).expect(200)).body.data;
  assert.match(note.delivery.destinationSummary, /Departamento 501/); assert.ok(!JSON.stringify(note).includes('NOTA_PRIVADA'));
  await customer.mutate('put', `/orders/${_id}/delivery-completion`).expect(403);
  const closed = (await dispatcher.mutate('put', `/orders/${_id}/delivery-completion`).expect(200)).body.data;
  const repeated = (await admin.mutate('put', `/orders/${_id}/delivery-completion`).expect(200)).body.data; assert.equal(repeated.deliveredAt, closed.deliveredAt);
  assert.equal(await db.collection('auditEvents').countDocuments({ service: 'C10', resourceId: _id }), 1);
  const date = DateTime.now().setZone('America/Santiago').toISODate(), queue = await dispatcher.agent.get(`/api/v1/dispatch-orders?date=${date}`).expect(200); assert.ok(!queue.body.data.some(order => order.orderId === String(_id)));
  await dispatcher.agent.get(`/api/v1/orders/${_id}/dispatch-note`).expect(409); await admin.mutate('put', `/orders/${_id}/cancellation`, { reason: 'Anular pedido entregado' }).expect(409);
  const future = new Date(new Date(closed.deliveredAt).getTime() + 366 * 86400000); await purgeClosedOrderAddresses({ db, client }, future);
  const purged = await db.collection('orders').findOne({ _id }); assert.deepEqual(purged.delivery.address, { commune: 'Recoleta' }); assert.ok(purged.privacy.addressPurgedAt);
  const cancelled = { ...order, _id: new ObjectId(), number: 'AUDIT-CANCELLED', status: 'cancelled' }; await db.collection('orders').insertOne(cancelled); await dispatcher.mutate('put', `/orders/${cancelled._id}/delivery-completion`).expect(409);
});

test('Carrito: IDs distintos, nombres repetidos y renombrados conservan filas, importes y cantidades', async () => {
  const buttons = [];
  const makeButton = (id, price) => {
    const classes = new Set(), elements = new Map();
    const b = { dataset: {}, classList: { contains: key => classes.has(key), toggle: (key, value) => value ? classes.add(key) : classes.delete(key) }, querySelector: selector => { if (!elements.has(selector)) elements.set(selector, { setAttribute() {}, textContent: '' }); return elements.get(selector); }, addEventListener: (_name, fn) => b.handler = fn, closest: selector => selector === '.card-body' ? { querySelector: selector => ({ textContent: selector === '.card-title' ? 'Nombre repetido' : '$ ' + price.toLocaleString('es-CL') }) } : selector === '.card' ? { querySelector: () => ({ getAttribute: () => '' }) } : { dataset: { productId: id } } }; buttons.push(b); return b;
  };
  const ids = ['1'.repeat(24), '2'.repeat(24)]; makeButton(ids[0], 6000); makeButton(ids[1], 8000);
  const context = vm.createContext({ document: { addEventListener() {}, querySelectorAll: () => buttons, getElementById: () => null }, window: {}, Intl, Date });
  vm.runInContext(await fs.readFile(new URL('../../frontend/publico/acciones_pedir.js', import.meta.url), 'utf8'), context); vm.runInContext('renderizarCarrito=()=>{}; inicializarBotonesCarrito();', context);
  for (const b of buttons) b.handler.call(b, { target: { closest: () => null } });
  let lines = vm.runInContext('Object.values(carrito)', context); assert.equal(lines.length, 2); assert.equal(lines.reduce((sum, line) => sum + line.precio * line.cantidad, 0), 14000);
  context.products = ids.map((id, index) => ({ id, name: 'Nuevo nombre igual', price: index ? 8000 : 6000 })); vm.runInContext('actualizarCarritoDesdeCatalogo(products)', context);
  lines = vm.runInContext('Object.values(carrito)', context); assert.equal(lines.length, 2); assert.ok(lines.every(line => line.cantidad === 1 && line.nombre === 'Nuevo nombre igual'));
});

test('Carrito: limita productos y promociones al stock de la sucursal y avisa si el carrito queda sobre el nuevo stock', async () => {
  const id = '3'.repeat(24), classes = new Set(), status = { textContent: '', hidden: true };
  const card = { dataset: { productId: id, branchAvailableQuantity: '3' }, querySelector: () => ({ textContent: '$ 6.500' }) };
  const button = {
    dataset: {}, classList: { contains: key => classes.has(key), toggle: (key, value) => value ? classes.add(key) : classes.delete(key) },
    querySelector: selector => selector === '.controles-extra' ? { setAttribute() {} } : { textContent: '', setAttribute() {} },
    addEventListener: (_name, fn) => button.handler = fn,
    closest: selector => selector === '.card-body' ? { querySelector: value => ({ textContent: value === '.card-title' ? 'Producto de prueba' : '$ 6.500' }) } : selector === '.bloque_producto' ? card : selector === '.card' ? { querySelector: () => ({ getAttribute: () => '' }) } : null
  };
  const context = vm.createContext({
    document: { addEventListener() {}, querySelectorAll: selector => selector === '.bloque_producto .btn-dark' ? [button] : [card], querySelector: () => card, getElementById: name => name === 'cartStockStatus' ? status : null },
    window: { SandwichCatalogContext: { selectedBranch: { name: 'Recoleta' }, promotions: [{ productId: id, requiredUnits: 2, chargedUnits: 1, id: '4'.repeat(24) }] } },
    Intl, Date
  });
  vm.runInContext(await fs.readFile(new URL('../../frontend/publico/acciones_pedir.js', import.meta.url), 'utf8'), context);
  vm.runInContext('renderizarCarrito=()=>{}; inicializarBotonesCarrito(); esMartesEnSantiago=()=>true;', context);
  const clickAdd = () => button.handler.call(button, { target: { closest: selector => selector === '.btn-sumar' ? {} : null } });
  clickAdd(); clickAdd(); clickAdd(); clickAdd();
  assert.equal(vm.runInContext('Object.values(carrito)[0].cantidad', context), 3);
  assert.equal(status.hidden, false); assert.match(status.textContent, /Recoleta.*máximo actual de 3.*carrito ya contiene 3/);
  vm.runInContext('carrito = Object.create(null); carrito[claveCarrito("'+id+'") ]={productId:"'+id+'",cantidad:2,unitsPerItem:1}; agregarPromo2x1();', context);
  assert.equal(vm.runInContext('Object.values(carrito).reduce((sum,item)=>sum+item.cantidad*(item.unitsPerItem||1),0)', context), 2);
  assert.match(status.textContent, /máximo actual de 3.*carrito ya contiene 2/);
  card.dataset.branchAvailableQuantity = '1';
  assert.equal(vm.runInContext('validarStockCarrito()', context), false);
  assert.match(status.textContent, /Tu carrito supera el stock de Recoleta/);
});

test('Concurrencia: conflictos transitorios no abren el circuito de almacenamiento', async () => {
  let conflicts = true, calls = 0;
  const transport = createTransport({ actor: 'orders', keys: {}, urls: { storage: 'https://example.test' }, fetcher: async () => {
    calls++;
    return conflicts ? new Response(JSON.stringify({ failure: { code: 112, errorLabels: ['TransientTransactionError'], message: 'Conflicto sintético' } }), { status: 500 }) : new Response(JSON.stringify({ payload: pack(true) }), { status: 200 });
  } });
  for (let attempt = 0; attempt < 6; attempt++) await assert.rejects(transport.rpc('storage', '/internal/storage', {}), error => error.code === 112 && error.hasErrorLabel('TransientTransactionError'));
  conflicts = false; assert.equal(await transport.rpc('storage', '/internal/storage', {}), true); assert.equal(calls, 7);
});
test('Concurrencia: una transacción en conflicto libera su sesión y reintenta el trabajo completo', async () => {
  const operations = []; let attempts = 0, tickets = 0;
  const transport = { rpc: async (_target, _path, command) => { operations.push(command); return command.operation === 'begin' ? String(++tickets) : true; } };
  const session = remoteClient(transport).startSession();
  assert.equal(await session.withTransaction(async () => { attempts++; if (attempts < 4) throw Object.assign(new Error('Conflicto sintético'), { code: 112 }); return 'committed'; }), 'committed');
  await session.endSession(); assert.equal(attempts, 4); assert.equal(operations.filter(command => command.operation === 'abort').length, 3); assert.equal(operations.filter(command => command.operation === 'end').length, 4);
});
test('Concurrencia: pedidos del mismo producto esperan antes de la transacción y liberan la cola tras errores', async () => {
  let active = 0, maximum = 0;
  const product = new ObjectId();
  const work = fail => withCheckoutProducts(db, [product], async () => { active++; maximum = Math.max(maximum, active); try { await new Promise(resolve => setTimeout(resolve, 10)); if (fail) throw new Error('Fallo sintético'); } finally { active--; } });
  const results = await Promise.allSettled([work(false), work(true), work(false)]); assert.equal(maximum, 1); assert.equal(results.filter(result => result.status === 'fulfilled').length, 2);
  await work(false); assert.equal(active, 0);
});
