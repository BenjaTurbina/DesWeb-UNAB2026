// Comprueba la preparación del pago y la recuperación de respuestas que no llegaron.
import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { connectDatabase, createIndexes } from '../../backend/db.js';
import { encrypt } from '../../backend/lib/encryption.js';
import { ApiError } from '../../backend/lib/errors.js';
import iniciarPago from '../../backend/services/cliente/s08-iniciar-pago.js';
import { ensurePaymentStarted, recoverPaymentStarts } from '../../backend/domain/payment-start.js';

const database = `sandwichdv_payment_start_test_${randomUUID().replaceAll('-', '')}`;
let db, client, oldKey, user, order, adapters, calls, startHook;
before(async () => {
  oldKey = process.env.INTEGRATION_ENCRYPTION_KEY;
  process.env.INTEGRATION_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  ({ db, client } = await connectDatabase(database)); await createIndexes(db);
});
beforeEach(async () => {
  for (const collection of ['users', 'orders', 'payments', 'idempotency']) await db.collection(collection).deleteMany({});
  user = { _id: new ObjectId(), role: 'client', active: true, emailVerified: true, activationStatus: 'ready' };
  order = { _id: new ObjectId(), clientId: user._id, status: 'pending_payment', amounts: { total: 6500, currency: 'CLP' }, paymentExpiresAt: new Date(Date.now() + 900000) };
  await db.collection('users').insertOne(user); await db.collection('orders').insertOne(order);
  calls = []; startHook = null;
  adapters = {
    paymentConfigured: () => true, paymentStartRecovery: () => 'redirect_only', paymentStartProvider: () => 'test-provider',
    startPayment: async payment => {
      calls.push(payment); if (startHook) await startHook(payment);
      return { provider: 'test', reference: payment._id.toHexString(), redirectUrl: 'https://example.test/pay' };
    }
  };
});
after(async () => {
  if (db && /^sandwichdv_payment_start_test_[a-f\d]{32}$/.test(db.databaseName)) await db.dropDatabase();
  await client?.close();
  if (oldKey === undefined) delete process.env.INTEGRATION_ENCRYPTION_KEY; else process.env.INTEGRATION_ENCRYPTION_KEY = oldKey;
});
const ctx = () => ({ db, client, user, adapters });
const request = key => iniciarPago({ ...ctx(), req: { body: { orderId: order._id.toHexString(), paymentMethod: 'webpay' }, get: name => name === 'Idempotency-Key' ? key : undefined } });
const due = async () => db.collection('payments').updateMany({}, { $set: { startRetryAt: new Date(0) } });
const pending = () => db.collection('payments').findOne({ orderId: order._id });
async function insertPayment(fields = {}) {
  const payment = { _id: new ObjectId(), orderId: order._id, clientId: user._id, status: 'pending', active: true, verificationPending: true, provider: 'configured_adapter', amount: 6500, currency: 'CLP', startState: 'queued', startAttempts: 0, startRecoveryMode: 'redirect_only', startProvider: 'test-provider', createdAt: new Date(), ...fields };
  await db.collection('payments').insertOne(payment); return payment;
}
const unavailable = () => { throw new ApiError(503, 'SIMULATED_OUTAGE', 'Proveedor simulado no disponible.'); };

test('Inicio: recupera la misma clave y el mismo pago tras una caída, con espera entre intentos', async () => {
  const key = randomUUID(); startHook = unavailable;
  await assert.rejects(request(key), { code: 'SIMULATED_OUTAGE' });
  const payment = await pending(); assert.equal(payment.startState, 'retryable'); assert.equal(payment.startAttempts, 1);
  startHook = null;
  const waiting = await request(key); assert.equal(waiting.status, 202); assert.equal(waiting.data.action, null); assert.equal(calls.length, 1);
  await due(); const recovered = await request(key);
  assert.equal(recovered.status, 200); assert.equal(recovered.data.payment.id, payment._id.toHexString()); assert.ok(recovered.data.action.url);
  assert.equal(calls.length, 2); assert.equal(await db.collection('payments').countDocuments(), 1);
  assert.equal((await pending()).verificationPending, false); assert.equal(await db.collection('sales').countDocuments(), 0);
});

test('Inicio: la recuperación en segundo plano queda disponible al repetir la solicitud', async () => {
  const key = randomUUID(); adapters.paymentStartRecovery = () => 'idempotent'; startHook = unavailable;
  await assert.rejects(request(key)); startHook = null; await due();
  await recoverPaymentStarts(ctx()); const recovered = await request(key);
  assert.equal(recovered.status, 200); assert.ok(recovered.data.action);
  assert.equal(calls.length, 2); assert.ok(calls[0]._id.equals(calls[1]._id));
  assert.equal((await pending()).startState, 'ready');
});

test('Inicio: solicitudes concurrentes con claves distintas preparan un solo intento', async () => {
  let release, entered; const gate = new Promise(resolve => release = resolve), inside = new Promise(resolve => entered = resolve);
  startHook = async () => { entered(); await gate; };
  const first = request(randomUUID()); await inside;
  try {
    const second = await request(randomUUID()); assert.equal(second.status, 202); assert.equal(second.data.action, null);
    await recoverPaymentStarts(ctx()); assert.equal(calls.length, 1);
  } finally { release(); }
  assert.equal((await first).status, 201); assert.equal(await db.collection('payments').countDocuments({ active: true }), 1);
});

test('Inicio: recupera una reserva vencida y conserva el número de intento', async () => {
  const payment = await insertPayment({ startState: 'starting', startAttempts: 1, processingLease: 'abandoned', processingUntil: new Date(0), startRetryAt: new Date(0) });
  await recoverPaymentStarts(ctx()); const saved = await pending();
  assert.equal(saved.startState, 'ready'); assert.equal(saved.startAttempts, 2); assert.equal(saved.processingLease, undefined); assert.ok(saved._id.equals(payment._id));
});

test('Inicio: una respuesta cifrada guardada se aplica sin repetir al proveedor', async () => {
  const expires = new Date(Date.now() + 300000), token = encrypt('token-simulado');
  const payment = await insertPayment({ startState: 'received', startAttempts: 1, startRecoveryMode: 'manual', encryptedStartResult: encrypt(JSON.stringify({ provider: 'webpay_integration', reference: 'saved-reference', redirectUrl: 'https://example.test/pay', encryptedProviderToken: token, providerTokenHash: 'test-hash', gatewayUrl: 'https://example.test/gateway', gatewayExpiresAt: expires })) });
  const result = await ensurePaymentStarted(ctx(), payment._id);
  assert.equal(result.payment.providerReference, 'saved-reference'); assert.equal(calls.length, 0);
  const saved = await pending(); assert.equal(saved.encryptedStartResult, undefined); assert.equal(saved.encryptedProviderToken, token); assert.equal(saved.gatewayExpiresAt.getTime(), expires.getTime());
});

test('Inicio: si falla aplicar la respuesta, recupera lo guardado sin pedir otro enlace', async () => {
  const payment = await insertPayment({ startRecoveryMode: 'manual' }), original = db.collection.bind(db);
  let fail = true;
  const faultDb = { collection(name) {
    const collection = original(name);
    return new Proxy(collection, { get(target, key) {
      if (name === 'payments' && key === 'updateOne') return async (filter, update, options) => {
        if (update.$set?.startState === 'ready' && fail) { fail = false; throw new Error('Simulated database write failure'); }
        return target.updateOne(filter, update, options);
      };
      const value = target[key]; return typeof value === 'function' ? value.bind(target) : value;
    } });
  } };
  await assert.rejects(ensurePaymentStarted({ ...ctx(), db: faultDb }, payment._id), /Simulated/);
  const staged = await pending(); assert.equal(staged.startState, 'received'); assert.ok(staged.encryptedStartResult); assert.equal(staged.action, undefined);
  await ensurePaymentStarted(ctx(), payment._id); assert.equal(calls.length, 1); assert.equal((await pending()).startState, 'ready');
});

test('Inicio: reintenta escribir una respuesta recibida sin repetir la llamada externa', async () => {
  const payment = await insertPayment(), original = db.collection.bind(db); let failures = 0;
  const faultDb = { collection(name) {
    const collection = original(name);
    return new Proxy(collection, { get(target, key) {
      if (name === 'payments' && key === 'updateOne') return async (filter, update, options) => {
        if (update.$set?.encryptedStartResult && failures++ === 0) throw new Error('Temporary write failure');
        return target.updateOne(filter, update, options);
      };
      const value = target[key]; return typeof value === 'function' ? value.bind(target) : value;
    } });
  } };
  await ensurePaymentStarted({ ...ctx(), db: faultDb }, payment._id);
  assert.equal(calls.length, 1); assert.equal(failures, 2); assert.equal((await pending()).startState, 'ready');
});

test('Inicio: un adaptador sin garantía de repetición conserva el resultado incierto', async () => {
  delete adapters.paymentStartRecovery; startHook = unavailable; const key = randomUUID();
  await assert.rejects(request(key), { code: 'SIMULATED_OUTAGE' }); await due(); startHook = null;
  await assert.rejects(request(key), { code: 'PAYMENT_START_UNCERTAIN' }); await due(); await recoverPaymentStarts(ctx());
  assert.equal(calls.length, 1); assert.equal((await pending()).startState, 'uncertain'); assert.equal(await db.collection('payments').countDocuments(), 1);
});

test('Inicio: registros antiguos sin política requieren comprobación y no se reenvían', async () => {
  const payment = await insertPayment(); await db.collection('payments').updateOne({ _id: payment._id }, { $unset: { startState: '', startRecoveryMode: '', startProvider: '', startAttempts: '' } });
  await assert.rejects(ensurePaymentStarted(ctx(), payment._id), { code: 'PAYMENT_START_UNCERTAIN' });
  assert.equal(calls.length, 0); assert.equal((await pending()).active, true);
});

test('Inicio: cambiar de proveedor bloquea una repetición y también una respuesta pendiente de aplicar', async () => {
  for (const staged of [false, true]) {
    await db.collection('payments').deleteMany({});
    const payment = await insertPayment({ startState: 'retryable', startAttempts: 1, ...(staged ? { encryptedStartResult: encrypt(JSON.stringify({ provider: 'test', reference: 'old', redirectUrl: 'https://example.test/old' })) } : {}) });
    adapters.paymentStartProvider = () => 'another-provider';
    await assert.rejects(ensurePaymentStarted(ctx(), payment._id), { code: 'PAYMENT_START_UNCERTAIN' });
    assert.equal((await pending()).startLastError, 'PAYMENT_PROVIDER_CHANGED'); assert.equal(calls.length, 0);
  }
});

test('Inicio: el trabajador cierra pagos sin enlace de pedidos vencidos o cancelados', async () => {
  for (const state of ['expired', 'cancelled']) {
    await db.collection('payments').deleteMany({});
    await db.collection('orders').updateOne({ _id: order._id }, { $set: state === 'expired' ? { status: 'pending_payment', paymentExpiresAt: new Date(0) } : { status: 'cancelled' } });
    await insertPayment({ startState: 'uncertain', startRecoveryMode: 'manual' }); await recoverPaymentStarts(ctx());
    const saved = await pending(); assert.equal(saved.active, false); assert.equal(saved.startState, 'closed'); assert.equal(saved.status, 'pending');
    assert.equal(saved.closedReason, 'order_closed_before_start'); assert.equal(calls.length, 0);
  }
});

test('Inicio: cancelar durante la preparación impide devolver el enlace al cliente', async () => {
  const key = randomUUID();
  startHook = () => db.collection('orders').updateOne({ _id: order._id }, { $set: { status: 'cancelled' } });
  const response = await request(key); assert.equal(response.data.action, null);
  const replay = await request(key); assert.equal(replay.data.action, null); assert.equal(calls.length, 1);
});

test('Inicio: una confirmación solicitada o un token existente nunca se reinician', async () => {
  for (const fields of [{ confirmationRequestedAt: new Date() }, { encryptedProviderToken: encrypt('known-token') }, { status: 'approved' }, { status: 'declined', active: false }]) {
    await db.collection('payments').deleteMany({}); const payment = await insertPayment(fields);
    await ensurePaymentStarted(ctx(), payment._id); await recoverPaymentStarts(ctx()); assert.equal(calls.length, 0);
  }
});

test('Inicio: proveedor sin configuración aplaza el trabajo sin abrir transacciones externas', async () => {
  const payment = await insertPayment(); adapters.paymentConfigured = () => false;
  await recoverPaymentStarts(ctx()); assert.equal(calls.length, 0); assert.ok((await pending()).startRetryAt > new Date());
  await assert.rejects(ensurePaymentStarted(ctx(), payment._id), { code: 'INTEGRATION_NOT_CONFIGURED' });
});
