// Comprueba las opciones de perfil, dirección y tarjetas usando cuentas de prueba.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import { connectDatabase, createIndexes } from '../../backend/db.js';
import { createApp } from '../../backend/app.js';
import { hashPassword } from '../../backend/lib/security.js';
import { decrypt } from '../../backend/lib/encryption.js';
import { chileanPhone } from '../../backend/lib/validation.js';
import { config } from '../../backend/config.js';
import { ApiError } from '../../backend/lib/errors.js';
import { cardProvider } from '../../backend/integrations/oneclick.js';

const database = `sandwichdv_test_account_${randomUUID().replaceAll('-', '')}`;
const password = 'Temporary-Account-Test-2026!';
let db, client, app, customer, other, admin, started = 0, finished = 0, removed = 0, failRemoval = false;
const tokens = new Map();
const cards = {
  configured: () => true,
  async start({ username }) { started++; const token = randomBytes(32).toString('hex'); tokens.set(username, token); return { token, url: 'https://webpay3gint.transbank.cl/webpayserver/bp_multicode_inscription.cgi' }; },
  async finish() { finished++; return { approved: true, reference: 'provider-private-reference-only-for-tests', brand: 'Visa', last4: '6623' }; },
  async remove({ reference }) { if (failRemoval) throw new ApiError(503, 'CARD_PROVIDER_UNAVAILABLE', 'Proveedor no disponible'); assert.equal(reference, 'provider-private-reference-only-for-tests'); removed++; }
};
async function identity(role, profile = true) {
  const user = { _id: new ObjectId(), name: 'Cuenta de prueba', email: `${randomUUID()}@example.test`, role, passwordHash: await hashPassword(password), active: true, emailVerified: true, activationStatus: 'ready' };
  await db.collection('users').insertOne(user);
  if (role === 'client' && profile) await db.collection('clients').insertOne({ _id: user._id, run: `${user._id}`, phone: '+56912345678', address: { street: 'Calle Original 123', commune: 'Recoleta', province: 'Santiago', region: 'Metropolitana de Santiago' } });
  const agent = request.agent(app);
  let session = (await agent.get('/api/v1/session')).body.data;
  const login = await agent.post('/api/v1/session').set('Origin', config.origin).set('X-CSRF-Token', session.csrfToken).send({ email: user.email, password }).expect(200);
  session = login.body.data;
  return { agent, user, cookie: login.headers['set-cookie'][0].split(';')[0], mutate(method, url, body) { return agent[method]('/api/v1' + url).set('Origin', config.origin).set('X-CSRF-Token', session.csrfToken).send(body); } };
}
before(async () => {
  ({ db, client } = await connectDatabase(database)); await createIndexes(db);
  process.env.INTEGRATION_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  app = createApp({ db, client, cards, rateLimits: false });
  customer = await identity('client'); other = await identity('client'); admin = await identity('administrator');
});
after(async () => { if (db && /^sandwichdv_test_account_[a-f0-9]{32}$/.test(db.databaseName)) await db.dropDatabase(); await client?.close(); });

test('Teléfono chileno: exactamente nueve dígitos nacionales, formato +56 al guardar', () => {
  assert.equal(chileanPhone.parse('912345678'), '+56912345678');
  assert.equal(chileanPhone.parse('+56 9 1234 5678'), '+56912345678');
  assert.equal(chileanPhone.parse('221234567'), '+56221234567');
  for (const value of ['91234567', '9123456789', '+54912345678', '+569123456789', '123456789', 'abcdefghi']) assert.equal(chileanPhone.safeParse(value).success, false, value);
});
test('Perfil: solo modifica nombre y dirección propios, con sesión y CSRF', async () => {
  const body = { name: 'Nombre actualizado', address: { street: 'Calle Nueva 456', apartment: 'Depto. 3', commune: 'Providencia', province: 'Santiago', region: 'Metropolitana de Santiago', notes: 'Tocar el timbre' } };
  await request(app).put('/api/v1/me/profile').send(body).expect(401);
  await customer.agent.put('/api/v1/me/profile').send(body).expect(403);
  await customer.mutate('put', '/me/profile', { ...body, role: 'administrator' }).expect(422);
  await customer.mutate('put', '/me/profile', { ...body, email: 'changed@example.test' }).expect(422);
  const updated = await customer.mutate('put', '/me/profile', body).expect(200);
  assert.equal(updated.body.data.user.id, customer.user._id.toHexString());
  assert.equal(updated.body.data.user.name, body.name);
  assert.deepEqual(updated.body.data.user.address, body.address);
  const session = await customer.agent.get('/api/v1/session').expect(200);
  assert.deepEqual(session.body.data.user.address, body.address);
  assert.equal(session.body.data.user.email, customer.user.email);
  assert.equal((await db.collection('clients').findOne({ _id: other.user._id })).address.street, 'Calle Original 123');
  assert.ok(!JSON.stringify(updated.body).includes('passwordHash'));
});
test('Perfil de personal: permite nombre y conserva el rol sin crear perfil de cliente', async () => {
  await admin.mutate('put', '/me/profile', { name: 'Administrador actualizado' }).expect(200);
  const updated = await db.collection('users').findOne({ _id: admin.user._id });
  assert.equal(updated.role, 'administrator');
  assert.equal(await db.collection('clients').countDocuments({ _id: admin.user._id }), 0);
  await admin.mutate('put', '/me/profile', { name: 'Administrador', address: { street: 'Calle 123', commune: 'Santiago', province: 'Santiago', region: 'Metropolitana' } }).expect(422);
});
test('Tarjetas: inscripción única, confirmación del proveedor y lista sin secretos', async () => {
  await request(app).get('/api/v1/me/payment-methods').expect(401);
  await admin.agent.get('/api/v1/me/payment-methods').expect(403);
  await customer.mutate('post', '/me/payment-method-enrollments', { cardNumber: 'dato-no-permitido' }).expect(422);
  const [first, second] = await Promise.all([customer.mutate('post', '/me/payment-method-enrollments', {}), customer.mutate('post', '/me/payment-method-enrollments', {})]);
  assert.ok([201, 202].includes(first.status), JSON.stringify(first.body));
  assert.ok([201, 202].includes(second.status), JSON.stringify(second.body));
  assert.equal(started, 1);
  const enrollment = await db.collection('cardEnrollments').findOne({ userId: customer.user._id });
  const providerToken = tokens.get(customer.user._id.toHexString());
  assert.equal(decrypt(enrollment.encryptedToken), providerToken);
  assert.ok(!JSON.stringify(first.body).includes(providerToken));
  await other.agent.get(`/integrations/oneclick/${enrollment._id}`).expect(404);
  await customer.agent.get(`/integrations/oneclick/${enrollment._id}`).expect(200);
  await request(app).get('/integrations/oneclick/return?TBK_TOKEN=unknown-token').expect(404);
  await request(app).get('/integrations/oneclick/return').query({ TBK_TOKEN: providerToken }).expect(303);
  await request(app).get('/integrations/oneclick/return').query({ TBK_TOKEN: providerToken }).expect(303);
  assert.equal(finished, 1);
  const listed = await customer.agent.get('/api/v1/me/payment-methods').expect(200);
  assert.equal(listed.body.data.cards.length, 1);
  assert.deepEqual(Object.keys(listed.body.data.cards[0]).sort(), ['brand', 'environment', 'id', 'last4', 'removalPending']);
  assert.equal(listed.body.data.cards[0].last4, '6623');
  assert.ok(!JSON.stringify(listed.body).includes('provider-private-reference'));
  const saved = await db.collection('savedPaymentMethods').findOne({ userId: customer.user._id });
  assert.equal(decrypt(saved.encryptedReference), 'provider-private-reference-only-for-tests');
  assert.equal(saved.cardNumber, undefined); assert.equal(saved.cvv, undefined);
  await customer.mutate('post', '/me/payment-method-enrollments', {}).expect(409);
});
test('Tarjetas: eliminación propia, fallo del proveedor conserva referencia para reintentar', async () => {
  const card = await db.collection('savedPaymentMethods').findOne({ userId: customer.user._id });
  await other.mutate('delete', `/me/payment-methods/${card._id}`, {}).expect(404);
  assert.equal(removed, 0);
  failRemoval = true;
  await customer.mutate('delete', `/me/payment-methods/${card._id}`, {}).expect(503);
  assert.equal(await db.collection('savedPaymentMethods').countDocuments({ _id: card._id }), 1);
  failRemoval = false;
  await customer.mutate('delete', `/me/payment-methods/${card._id}`, {}).expect(200);
  assert.equal(removed, 1);
  assert.equal(await db.collection('savedPaymentMethods').countDocuments({ _id: card._id }), 0);
});
test('Cerrar sesión invalida la cookie anterior y permite volver al registro anónimo', async () => {
  const response = await customer.mutate('delete', '/session', {}).expect(200);
  assert.equal(response.body.data.authenticated, false);
  const current = await customer.agent.get('/api/v1/session').expect(200);
  assert.equal(current.body.data.user, null);
  const previous = await request(app).get('/api/v1/session').set('Cookie', customer.cookie).expect(200);
  assert.equal(previous.body.data.authenticated, false);
});
test('Oneclick: solo integración, extrae últimos cuatro dígitos y confirma eliminación con el proveedor', async t => {
  process.env.PAYMENT_PROVIDER = 'webpay_integration';
  const methods = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.startsWith('https://webpay3gint.transbank.cl/rswebpaytransaction/api/oneclick/v1.2/inscriptions'));
    methods.push(options.method);
    if (options.method === 'POST') return Response.json({ token: 'test-only-token', url_webpay: 'https://webpay3gint.transbank.cl/webpayserver/bp_multicode_inscription.cgi' });
    if (options.method === 'PUT') return Response.json({ response_code: 0, tbk_user: 'test-provider-reference', card_type: 'Redcompra', card_number: 'XXXXXXXXXXXX1234' });
    return new Response(null, { status: 204 });
  });
  const started = await cardProvider.start({ username: 'test-user', email: 'test@example.test', returnUrl: 'http://127.0.0.1:3000/integrations/oneclick/return' });
  const checked = await cardProvider.finish(started.token);
  assert.deepEqual(checked, { approved: true, reference: 'test-provider-reference', brand: 'Redcompra', last4: '1234' });
  await cardProvider.remove({ reference: checked.reference, username: 'test-user' });
  assert.deepEqual(methods, ['POST', 'PUT', 'DELETE']);
});
