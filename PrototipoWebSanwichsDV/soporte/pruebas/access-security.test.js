// Comprueba las sesiones, los cambios de rol y los intentos de acceder sin los permisos necesarios.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { DateTime } from 'luxon';
import request from 'supertest';
import { createApp } from '../../backend/app.js';
import { connectDatabase, createIndexes } from '../../backend/db.js';
import { config } from '../../backend/config.js';
import { hash, hashPassword, newSession, sessionContext } from '../../backend/lib/security.js';
import { SecretProvider } from '../../backend/gateway/secret-provider.js';

const database = 'sandwichdv_test_access_' + randomUUID().replaceAll('-', '');
const roles = ['client', 'administrator', 'owner', 'cashier', 'dispatch'];
const password = 'Acceso-Solo-Pruebas-2026!';
const address = { street: 'Calle de Prueba 123', commune: 'Recoleta', province: 'Santiago', region: 'Metropolitana' };
const today = DateTime.now().setZone('America/Santiago').toISODate();
let db, client, app, entry, passwordHash;
const identities = {}, forwarded = [];

async function session(user) {
  let cookie, options;
  const saved = await newSession({ db, user, res: { cookie(name, value, flags) { cookie = name + '=' + value; options = flags; } } }, user?._id);
  return { user, cookie, csrf: saved.csrfToken, saved, options };
}
async function identity(role) {
  const user = { _id: new ObjectId(), name: 'Cuenta de prueba', email: randomUUID() + '@example.test', role, passwordHash, active: true, emailVerified: true, activationStatus: 'ready' };
  await db.collection('users').insertOne(user);
  if (role === 'client') await db.collection('clients').insertOne({ _id: user._id, run: user._id.toHexString(), phone: '+56912345678', address });
  return session(user);
}
function mutate(server, actor, path, body, method = 'put') {
  return request(server)[method](path).set('Cookie', actor.cookie).set('Origin', config.origin).set('X-CSRF-Token', actor.csrf).send(body);
}
const protectedPath = role => ({ client: '/api/v1/me/payment-methods', administrator: '/api/v1/users', owner: '/api/v1/products?scope=admin', cashier: '/api/v1/me/cash-register?date=' + today, dispatch: '/api/v1/dispatch-orders?date=' + today })[role];

before(async () => {
  ({ db, client } = await connectDatabase(database));
  await createIndexes(db);
  passwordHash = await hashPassword(password);
  app = createApp({ db, client, rateLimits: false });
  identities.visitor = await session();
  for (const role of roles) identities[role] = await identity(role);
  const forward = async (service, _req, res) => { forwarded.push(service); res.json({ data: { service } }); };
  forward.context = req => sessionContext(req, null, db);
  entry = createApp({ forward, rateLimits: false });
});
after(async () => {
  if (db && /^sandwichdv_test_access_[a-f0-9]{32}$/.test(db.databaseName)) await db.dropDatabase();
  await client?.close();
});

test('Acceso: las 44 rutas rechazan roles incorrectos antes de reenviar, aunque se falsifiquen cabeceras', async () => {
  const catalog = JSON.parse(await fs.readFile(new URL('../documentacion/contratos/catalogo-operaciones.json', import.meta.url), 'utf8'));
  const everyone = ['visitor', ...roles], staff = roles;
  const expected = {
    S01: everyone, S02: ['visitor'], S03: everyone, S04: ['visitor'], S05: ['visitor', 'client'],
    S06: ['client'], S07: ['client'], S08: ['client'], S09: ['administrator', 'owner'], S10: ['administrator'], S11: ['administrator'],
    S12: [], S13: [], S14: ['cashier'], S15: ['administrator'], S16: ['administrator'], S17: ['administrator'], S18: ['administrator','client'], S19: ['administrator', 'dispatch'], S20: ['administrator', 'dispatch'], S21:['administrator'], S22:['administrator'],
    A01: staff, A02: ['client'], A03: ['client'], A04: ['client'], A05: everyone, A06: ['visitor'], A07: ['visitor'], A08: ['visitor'], A09: ['visitor'], A10: ['client'],
    A11: ['administrator'], A12: ['administrator'], A13: ['administrator'], A14: ['administrator'], A15: ['administrator'],
    C01: everyone, C02: ['client'], C03: ['cashier'], C04: ['client', 'administrator', 'dispatch'], C06: ['client', 'administrator', 'dispatch'], C07: everyone, C08: ['administrator', 'dispatch'], C09: ['administrator', 'owner'], C10: ['administrator', 'dispatch'], C11:['client']
  };
  assert.equal(catalog.operations.length, 47);
  assert.equal(Object.keys(expected).length, 47);
  for (const operation of catalog.operations) for (const role of everyone) {
    const actor = identities[role], count = forwarded.length, example = operation.exampleRequest;
    const call = request(entry)[operation.method.toLowerCase()](example.url).set('Cookie', actor.cookie)
      .set('X-User-Role', 'administrator').set('X-User-Id', identities.administrator.user._id.toHexString()).set('X-Sandwich-Caller', 'entry');
    if (operation.method !== 'GET') call.set('Origin', config.origin).set('X-CSRF-Token', actor.csrf).set('Idempotency-Key', randomUUID()).send(example.body || {});
    const response = await call;
    if (expected[operation.id].includes(role)) {
      assert.equal(response.status, 200, operation.id + '/' + role + ': ' + JSON.stringify(response.body));
      assert.equal(forwarded.length, count + 1);
    } else {
      assert.ok([401, 403].includes(response.status), operation.id + '/' + role + ': ' + response.status);
      assert.equal(forwarded.length, count);
    }
  }
  for (const role of everyone) await request(entry).get('/api/v1/products?scope=admin').set('Cookie', identities[role].cookie).expect(['administrator', 'owner'].includes(role) ? 200 : role === 'visitor' ? 401 : 403);
});

test('Acceso: cookies alteradas, firmas ajenas y el identificador sin firma no sirven para suplantar al administrador', async () => {
  const admin = identities.administrator, value = admin.cookie.slice(4), parts = value.split('.');
  const other = new SecretProvider(Object.fromEntries(['session', 'csrf', 'context'].map(purpose => [purpose, randomBytes(32).toString('hex')])));
  const invalid = [
    'sid=' + parts[1],
    'sid=' + value.slice(0, -1) + (value.endsWith('a') ? 'b' : 'a'),
    'sid=' + other.signSession(parts[1], new Date(Date.now() + 3600000)),
    'sid=' + JSON.stringify({ role: 'administrator', userId: admin.user._id.toHexString() })
  ];
  for (const cookie of invalid) {
    const count = forwarded.length;
    await request(entry).get('/api/v1/users').set('Cookie', cookie).expect(401);
    assert.equal(forwarded.length, count);
  }
  await request(app).get('/api/v1/users').set('Authorization', 'Bearer ' + value).expect(401);
});

test('Acceso: un usuario no puede elevar su rol desde perfil, cabeceras o la ruta de personal', async () => {
  for (const role of roles) {
    const actor = identities[role];
    await mutate(app, actor, '/api/v1/me/profile', { name: 'Intento de cambio', role: 'administrator', ...(role === 'client' ? { address } : {}) }).expect(422);
    assert.equal((await db.collection('users').findOne({ _id: actor.user._id })).role, role);
    if (role !== 'administrator') {
      await mutate(app, actor, '/api/v1/users/' + actor.user._id, { name: actor.user.name, email: actor.user.email, role: 'administrator', active: true }).expect(403);
    }
  }
});

test('Acceso: el CSRF de otra sesión y un origen externo no permiten modificar ninguna cuenta', async () => {
  for (const role of roles) {
    const actor = identities[role], body = { name: 'Nombre de prueba', ...(role === 'client' ? { address } : {}) };
    await request(app).put('/api/v1/me/profile').set('Cookie', actor.cookie).set('Origin', config.origin).set('X-CSRF-Token', identities.visitor.csrf).send(body).expect(403);
    await request(app).put('/api/v1/me/profile').set('Cookie', actor.cookie).set('Origin', 'https://example.test').set('X-CSRF-Token', actor.csrf).send(body).expect(403);
    assert.equal(actor.options.httpOnly, true);
    assert.equal(actor.options.sameSite, 'strict');
    assert.equal(actor.options.secure, config.production || config.origin.startsWith('https:'));
  }
});

test('Sesiones: una cookie completa copiada permite suplantar la cuenta mientras siga vigente', async () => {
  // Se reproduce el límite de una sesión basada en cookie, usando solo cuentas temporales.
  for (const role of roles) {
    const actor = identities[role];
    const copied = await request(app).get('/api/v1/session').set('Cookie', actor.cookie).set('User-Agent', 'Otro navegador de prueba').expect(200);
    assert.equal(copied.body.data.user.id, actor.user._id.toHexString());
    assert.equal(copied.body.data.user.role, role);
    await request(app).get(protectedPath(role)).set('Cookie', actor.cookie).set('User-Agent', 'Otro navegador de prueba').expect(200);
    const change = await request(app).put('/api/v1/me/profile').set('Cookie', actor.cookie).set('User-Agent', 'Otro navegador de prueba')
      .set('Origin', config.origin).set('X-CSRF-Token', copied.body.data.csrfToken).send({ name: 'Cuenta de prueba', ...(role === 'client' ? { address } : {}) }).expect(200);
    assert.equal(change.body.data.user.id, actor.user._id.toHexString());
  }
});

test('Sesiones: cerrar sesión revoca también la cookie copiada para todos los roles', async () => {
  for (const role of roles) {
    const actor = await identity(role);
    await request(app).get(protectedPath(role)).set('Cookie', actor.cookie).expect(200);
    await mutate(app, actor, '/api/v1/session', {}, 'delete').expect(200);
    await request(app).get(protectedPath(role)).set('Cookie', actor.cookie).expect(401);
    assert.equal(await db.collection('sessions').countDocuments({ tokenHash: hash(actor.cookie.split('.')[1]) }), 0);
  }
});

test('Sesiones: vencimiento, deshabilitación y cambio de rol se comprueban con los datos actuales del backend', async () => {
  for (const role of roles) {
    const actor = await identity(role);
    await db.collection('users').updateOne({ _id: actor.user._id }, { $set: { active: false } });
    await request(app).get(protectedPath(role)).set('Cookie', actor.cookie).expect(403);
    await db.collection('users').updateOne({ _id: actor.user._id }, { $set: { active: true } });
    await db.collection('sessions').updateOne({ _id: actor.saved._id }, { $set: { expiresAt: new Date(0) } });
    await request(app).get(protectedPath(role)).set('Cookie', actor.cookie).expect(401);
  }
  const changed = await identity('owner');
  await request(app).get('/api/v1/products?scope=admin').set('Cookie', changed.cookie).expect(200);
  await db.collection('users').updateOne({ _id: changed.user._id }, { $set: { role: 'cashier' } });
  await request(app).get('/api/v1/products?scope=admin').set('Cookie', changed.cookie).expect(403);
});

test('Sesiones: el inicio de sesión cambia la cookie y la sesión previa no recibe permisos nuevos', async () => {
  const anonymous = await request(app).get('/api/v1/session').expect(200);
  const cookie = anonymous.headers['set-cookie'][0].split(';')[0];
  const login = await request(app).post('/api/v1/session').set('Cookie', cookie).set('Origin', config.origin).set('X-CSRF-Token', anonymous.body.data.csrfToken)
    .send({ email: identities.administrator.user.email, password }).expect(200);
  const signed = login.headers['set-cookie'][0].split(';')[0];
  assert.notEqual(signed, cookie);
  await request(app).get('/api/v1/users').set('Cookie', cookie).expect(401);
  await request(app).get('/api/v1/users').set('Cookie', signed).expect(200);
});

test('Paneles: el HTML es público, pero las operaciones administrativas requieren una cuenta autorizada', async () => {
  await request(app).get('/admin.html').expect(200);
  await request(app).get('/caja.html').expect(200);
  await request(app).get('/api/v1/users').expect(401);
  await request(app).get('/api/v1/me/cash-register?date=' + today).expect(401);
  await request(app).get('/.local/gateway-secrets.json').expect(404);
  await request(app).get('/backend/lib/security.js').expect(404);
});
