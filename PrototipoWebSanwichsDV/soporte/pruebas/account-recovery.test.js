// Comprueba la activación y la recuperación de contraseña, incluidos los enlaces vencidos y la confirmación de los campos.
import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import { load } from 'cheerio';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { connectDatabase, createIndexes } from '../../backend/db.js';
import { createApp } from '../../backend/app.js';
import { config } from '../../backend/config.js';
import { hash, hashPassword, verifyPassword } from '../../backend/lib/security.js';

const database = `sandwichdv_recovery_test_${randomUUID().replaceAll('-', '')}`;
const previousPassword = 'Previous-Only-Test-2026!', newPassword = 'New-Only-Test-2026!';
let db, client, app, user, value, challenge, previousHash;
before(async () => {
  ({ db, client } = await connectDatabase(database)); await createIndexes(db);
  previousHash = await hashPassword(previousPassword);
  app = createApp({ db, client, rateLimits: false });
});
beforeEach(async () => {
  for (const name of ['users', 'clients', 'sessions', 'accountChallenges']) await db.collection(name).deleteMany({});
  user = { _id: new ObjectId(), email: 'recovery@example.test', name: 'Prueba de recuperación', role: 'client', passwordHash: previousHash, active: true, emailVerified: true, activationStatus: 'ready' };
  await db.collection('users').insertOne(user);
  value = randomBytes(32).toString('hex');
  challenge = { _id: new ObjectId(), userId: user._id, email: user.email, tokenHash: hash(value), encryptedToken: 'test-only-placeholder', purpose: 'recover_password', status: 'pending', expiresAt: new Date(Date.now() + 60000) };
  await db.collection('accountChallenges').insertOne(challenge);
  await db.collection('sessions').insertOne({ userId: user._id, tokenHash: hash(randomUUID()), expiresAt: new Date(Date.now() + 60000) });
});
after(async () => {
  if (db && /^sandwichdv_recovery_test_[a-f\d]{32}$/.test(db.databaseName)) await db.dropDatabase();
  await client?.close();
});
const path = () => '/integrations/accounts/' + value;
const post = (origin = config.origin, password = newPassword, passwordConfirmation = password) => {
  const operation = request(app).post(path()).type('form');
  if (origin !== undefined && origin !== null) operation.set('Origin', origin);
  return operation.send({ password, passwordConfirmation });
};

test('Recuperación: el formulario conserva el origen del POST sin revelar el token como Referer', async () => {
  const response = await request(app).get(path()).expect(200);
  assert.equal(response.headers['referrer-policy'], 'strict-origin');
  assert.equal(response.headers['cache-control'], 'no-store');
  const $ = load(response.text);
  assert.equal($('form').attr('method'), 'post'); assert.equal($('input[name="password"]').attr('autocomplete'), 'new-password');
  assert.equal($('input[name="passwordConfirmation"]').attr('type'), 'password');
  assert.equal($('#togglePasswords').attr('type'), 'button');
  assert.equal($('script[src="/cuenta_confirmacion.js"]').length, 1);
  assert.equal($('script[src^="http"]').length, 0);
  assert.equal((await db.collection('accountChallenges').findOne({ _id: challenge._id })).status, 'pending');
});

test('Recuperación: confirmar es obligatorio y una diferencia no consume el enlace ni cambia la clave', async () => {
  for (const confirmation of ['', 'Different-Only-Test-2026!', newPassword + ' ']) {
    const response = await post(config.origin, newPassword, confirmation).expect(422);
    assert.match(response.text, /Las contraseñas no coinciden/);
    assert.equal(response.headers['referrer-policy'], 'strict-origin');
    assert.ok(!response.text.includes(newPassword));
  }
  await request(app).post(path()).set('Origin', config.origin).type('form').send({ password: newPassword }).expect(422);
  assert.equal((await db.collection('users').findOne({ _id: user._id })).passwordHash, previousHash);
  assert.equal((await db.collection('accountChallenges').findOne({ _id: challenge._id })).status, 'pending');
  assert.equal(await db.collection('sessions').countDocuments({ userId: user._id }), 1);
  await post().expect(200);
});

test('Recuperación: permite mostrar y ocultar ambas claves y corregir diferencias antes de enviar', async () => {
  class Control extends EventTarget {
    constructor() { super(); this.type = 'password'; this.value = ''; this.hidden = true; this.attributes = {}; }
    setAttribute(name, value) { this.attributes[name] = value; }
    setCustomValidity(value) { this.validationMessage = value; }
    reportValidity() { this.reported = true; }
    focus() { this.focused = true; }
  }
  const ids = ['accountConfirmationForm', 'newPassword', 'confirmPassword', 'togglePasswords', 'passwordMatchError'];
  const elements = Object.fromEntries(ids.map(id => [id, new Control()]));
  vm.runInNewContext(await fs.readFile(new URL('../../frontend/compartido/cuenta_confirmacion.js', import.meta.url), 'utf8'), { document: { getElementById: id => elements[id] } });
  const { accountConfirmationForm: form, newPassword: first, confirmPassword: second, togglePasswords: toggle, passwordMatchError: error } = elements;
  assert.equal(toggle.hidden, false); toggle.dispatchEvent(new Event('click'));
  assert.equal(first.type, 'text'); assert.equal(second.type, 'text'); assert.equal(toggle.attributes['aria-pressed'], 'true');
  toggle.dispatchEvent(new Event('click')); assert.equal(first.type, 'password'); assert.equal(second.type, 'password');
  first.value = 'value with spaces '; second.value = 'value with spaces'; second.dispatchEvent(new Event('input'));
  assert.equal(error.hidden, false); assert.ok(second.validationMessage);
  const blocked = new Event('submit', { cancelable: true }); form.dispatchEvent(blocked);
  assert.equal(blocked.defaultPrevented, true); assert.equal(second.focused, true);
  second.value = first.value; second.dispatchEvent(new Event('input'));
  assert.equal(error.hidden, true); assert.equal(second.validationMessage, '');
  const accepted = new Event('submit', { cancelable: true }); form.dispatchEvent(accepted); assert.equal(accepted.defaultPrevented, false);
  first.value = 'changed again'; first.dispatchEvent(new Event('input')); assert.equal(error.hidden, false);
  await request(app).get('/cuenta_confirmacion.js').expect(200);
});

test('Recuperación: orígenes externos, ausentes o null no cambian la clave ni consumen el enlace', async () => {
  for (const origin of ['https://external.example.test', 'null', null, config.origin + '.evil.test']) {
    const response = await post(origin).expect(403); assert.equal(response.body.error.code, 'CSRF_INVALID');
  }
  assert.equal((await db.collection('users').findOne({ _id: user._id })).passwordHash, previousHash);
  assert.equal((await db.collection('accountChallenges').findOne({ _id: challenge._id })).status, 'pending');
  assert.equal(await db.collection('sessions').countDocuments({ userId: user._id }), 1);
});

test('Recuperación: cambia la contraseña, revoca sesiones y rechaza reutilizar el enlace', async () => {
  await request(app).get(path()).expect(200);
  const response = await post().expect(200); assert.match(response.text, /Solicitud completada/);
  const saved = await db.collection('users').findOne({ _id: user._id });
  assert.equal(await verifyPassword(newPassword, saved.passwordHash), true); assert.equal(await verifyPassword(previousPassword, saved.passwordHash), false);
  assert.equal(saved.role, 'client'); assert.equal(await db.collection('sessions').countDocuments({ userId: user._id }), 0);
  const used = await db.collection('accountChallenges').findOne({ _id: challenge._id });
  assert.equal(used.status, 'used'); assert.equal(used.encryptedToken, undefined);
  await post().expect(410); await request(app).get(path()).expect(410);
});

test('Recuperación: contraseña inválida o enlace vencido mantienen la cuenta intacta', async () => {
  await post(config.origin, 'short').expect(422);
  assert.equal((await db.collection('accountChallenges').findOne({ _id: challenge._id })).status, 'pending');
  await db.collection('accountChallenges').updateOne({ _id: challenge._id }, { $set: { expiresAt: new Date(0) } });
  await post().expect(410); await request(app).get(path()).expect(410);
  assert.equal((await db.collection('users').findOne({ _id: user._id })).passwordHash, previousHash);
});

test('Recuperación: un correo cambiado revierte la operación y no habilita una cuenta desactivada', async () => {
  await db.collection('users').updateOne({ _id: user._id }, { $set: { email: 'changed@example.test', active: false } });
  const rejected = await post().expect(409); assert.equal(rejected.body.error.code, 'ACCOUNT_CHANGED');
  assert.equal((await db.collection('accountChallenges').findOne({ _id: challenge._id })).status, 'pending');
  await db.collection('users').updateOne({ _id: user._id }, { $set: { email: user.email } });
  await post().expect(200); const saved = await db.collection('users').findOne({ _id: user._id });
  assert.equal(saved.active, false); assert.equal(await verifyPassword(newPassword, saved.passwordHash), true);
});

test('Activación: el formulario compartido conserva la verificación sin contraseña', async () => {
  await db.collection('accountChallenges').updateOne({ _id: challenge._id }, { $set: { purpose: 'verify_email' } });
  await db.collection('users').updateOne({ _id: user._id }, { $set: { emailVerified: false, activationStatus: 'pending' } });
  const page = await request(app).get(path()).expect(200);
  assert.equal(page.headers['referrer-policy'], 'strict-origin'); assert.equal(load(page.text)('input[name="password"]').length, 0);
  await request(app).post(path()).set('Origin', config.origin).type('form').send({}).expect(200);
  const saved = await db.collection('users').findOne({ _id: user._id });
  assert.equal(saved.emailVerified, true); assert.equal(saved.activationStatus, 'ready'); assert.equal(saved.passwordHash, previousHash);
});
