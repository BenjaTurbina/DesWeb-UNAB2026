import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { parse, registration, paging, text, oid } from '../lib/validation.js';
import { result, ensure } from '../lib/errors.js';
import { transaction } from '../db.js';
import { auditChange } from '../access/audit.js';
import { teamDTO } from '../lib/dto.js';
import { maskRun } from '../privacy/policy.js';

// El cliente establece su propia contraseña mediante un enlace de un solo uso.
const editable = registration.omit({ password: true }).extend({ active: z.boolean().default(true) });
const query = z.strictObject({ ...paging, q: text(1, 100).optional() });
const dto = (user, profile) => ({ ...teamDTO(user), run: profile.run, birthDate: profile.birthDate, sex: profile.sex, phone: profile.phone, address: profile.address });

// Invalida los enlaces anteriores y deja listo el trabajo para enviar uno nuevo.
async function activation(ctx, user, session) {
  const previous = await ctx.db.collection('jobs').findOne({ type: 'activate_client', resourceId: user._id }, { session });
  ensure(!previous || Date.now() - new Date(previous.createdAt).getTime() >= 60000, 429, 'VERIFICATION_COOLDOWN', 'Espera un minuto antes de enviar otro enlace.');
  const now = new Date();
  await ctx.db.collection('accountChallenges').updateMany({ userId: user._id, status: 'pending' }, { $set: { status: 'revoked' }, $unset: { encryptedToken: '' } }, { session });
  await ctx.db.collection('jobs').updateOne({ type: 'activate_client', resourceId: user._id }, { $set: { status: 'queued', generation: now, createdAt: now, nextAttemptAt: now, attempts: 0 }, $unset: { leaseUntil: '', lastError: '', completedAt: '' } }, { upsert: true, session });
}
// El listado muestra el RUN enmascarado; el detalle del cliente se consulta por separado.
export async function listClients(ctx) {
  const q = parse(query, ctx.req.query, 'query'), term = q.q?.toLocaleLowerCase('es');
  const users = (await ctx.db.collection('users').find({ role: 'client' }).sort({ _id: 1 }).toArray()).filter(user => !term || [user.name, user.email].some(value => value.toLocaleLowerCase('es').includes(term)));
  const selected = users.slice((q.page - 1) * q.limit, q.page * q.limit), values = [];
  for (const user of selected) {
    const profile = await ctx.db.collection('clients').findOne({ _id: user._id });
    values.push({ ...teamDTO(user), run: maskRun(profile?.run) });
  }
  return result(values, 200, { page: q.page, limit: q.limit, total: users.length, totalPages: Math.ceil(users.length / q.limit) });
}
export async function getClient(ctx) {
  const _id = oid(ctx.req.params.clientId), user = await ctx.db.collection('users').findOne({ _id, role: 'client' });
  const profile = user && await ctx.db.collection('clients').findOne({ _id });
  ensure(user && profile, 404, 'RESOURCE_NOT_FOUND', 'El cliente no está disponible.');
  return result({ client: dto(user, profile) });
}
export async function createClient(ctx) {
  const data = parse(editable, ctx.req.body), _id = new ObjectId(), now = new Date();
  const { name, email, active, ...profile } = data;
  const user = { _id, name, email, active, role: 'client', activationStatus: 'pending', emailVerified: false, createdAt: now, updatedAt: now };
  return transaction(ctx, async session => {
    await ctx.db.collection('users').insertOne(user, { session });
    await ctx.db.collection('clients').insertOne({ _id, ...profile }, { session });
    await activation(ctx, user, session);
    await auditChange(ctx, 'A13', _id, Object.keys(data), session);
    return result({ client: dto(user, profile), verification: { deliveryStatus: 'queued' } }, 201);
  });
}
export async function updateClient(ctx) {
  const data = parse(editable, ctx.req.body), _id = oid(ctx.req.params.clientId);
  return transaction(ctx, async session => {
    const user = await ctx.db.collection('users').findOne({ _id, role: 'client' }, { session });
    ensure(user, 404, 'RESOURCE_NOT_FOUND', 'El cliente no está disponible.');
    const { name, email, active, ...profile } = data, changedEmail = email !== user.email;
    const updated = await ctx.db.collection('users').findOneAndUpdate({ _id, role: 'client' }, { $set: { name, email, active, updatedAt: new Date(), ...(changedEmail ? { emailVerified: false, activationStatus: 'pending' } : {}) } }, { session, returnDocument: 'after' });
    const saved = await ctx.db.collection('clients').updateOne({ _id }, { $set: profile }, { session });
    ensure(saved.matchedCount === 1, 409, 'CLIENT_PROFILE_MISSING', 'El cliente no tiene un perfil completo.');
    // Un correo distinto requiere una nueva verificación; también se cierran las sesiones activas.
    if (changedEmail) {
      await ctx.db.collection('emailVerificationRequests').deleteMany({ _id }, { session });
      await activation(ctx, updated, session);
    }
    if (!active || changedEmail) await ctx.db.collection('sessions').deleteMany({ userId: _id }, { session });
    await auditChange(ctx, 'A14', _id, Object.keys(data), session);
    return result({ client: dto(updated, profile) });
  });
}
export async function resendClientActivation(ctx) {
  parse(z.strictObject({}), ctx.req.body);
  return transaction(ctx, async session => {
    const user = await ctx.db.collection('users').findOne({ _id: oid(ctx.req.params.clientId), role: 'client' }, { session });
    ensure(user, 404, 'RESOURCE_NOT_FOUND', 'El cliente no está disponible.');
    ensure(user.active && !user.emailVerified, 409, 'ACCOUNT_NOT_PENDING', 'La cuenta no tiene una activación pendiente o está deshabilitada.');
    await activation(ctx, user, session);
    await auditChange(ctx, 'A15', user._id, ['activationRequested'], session);
    return result({ verification: { deliveryStatus: 'queued' } }, 202);
  });
}
