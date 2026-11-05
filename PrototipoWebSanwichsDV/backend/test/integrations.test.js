import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { randomBytes } from 'node:crypto';
import { encrypt, decrypt } from '../lib/encryption.js';
import { hash } from '../lib/security.js';
import { startWebpay, verifyWebpay } from '../integrations/webpay.js';
import { sendEmail } from '../integrations/resend.js';

process.env.INTEGRATION_ENCRYPTION_KEY = randomBytes(32).toString('hex');

test('Webpay: token cifrado, referencia propia y destinos del entorno gratuito', async t => {
  const payment = { _id: new ObjectId(), orderId: new ObjectId(), amount: 6500 };
  const token = 'token-de-prueba-no-productivo';
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /^https:\/\/webpay3gint\.transbank\.cl\//);
    sent = JSON.parse(options.body);
    return Response.json({ token, url: 'https://webpay3gint.transbank.cl/webpayserver/initTransaction' });
  });
  const value = await startWebpay(payment);
  assert.equal(sent.amount, 6500);
  assert.equal(sent.buy_order, payment._id.toHexString());
  assert.equal(value.providerTokenHash, hash(token));
  assert.equal(decrypt(value.encryptedProviderToken), token);
  assert.ok(!value.redirectUrl.includes(token));
  assert.ok(!value.encryptedProviderToken.includes(token));
  const encrypted = encrypt('texto');
  assert.equal(decrypt(encrypted), 'texto');
  assert.throws(() => decrypt(encrypted.slice(0, -4) + 'AAAA'));
});
test('Webpay: verificar con proveedor y rechazar tokens ajenos', async t => {
  const token = 'otro-token-de-prueba';
  const payment = { _id: new ObjectId(), providerTokenHash: hash(token) };
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls++;
    if (options.method === 'GET') return Response.json({ status: 'INITIALIZED' });
    assert.equal(options.method, 'PUT');
    return Response.json({ buy_order: payment._id.toHexString(), amount: 6500, status: 'AUTHORIZED', response_code: 0 });
  });
  await assert.rejects(verifyWebpay(payment, { providerToken: 'ajeno' }), { code: 'PAYMENT_MISMATCH' });
  assert.equal(calls, 0);
  const value = await verifyWebpay(payment, { providerToken: token });
  assert.equal(value.status, 'approved'); assert.equal(value.amount, 6500); assert.equal(calls, 2);
});
test('Resend: ausencia de cuenta no se presenta como correo enviado', async () => {
  delete process.env.RESEND_API_KEY;
  await assert.rejects(sendEmail({ to: 'test@example.test', subject: 'Prueba', text: 'Prueba', idempotencyKey: 'test' }), { code: 'INTEGRATION_NOT_CONFIGURED' });
});
