import { ObjectId } from 'mongodb';
import { parse, registration } from '../lib/validation.js';
import { hashPassword, requireRoles } from '../lib/security.js';
import { result } from '../lib/errors.js';
import { transaction } from '../db.js';

export default async function registrarCliente(ctx) {
  if (ctx.user) requireRoles(ctx, ['administrator']);
  const data = parse(registration, ctx.req.body);
  const _id = new ObjectId(), now = new Date();
  const passwordHash = await hashPassword(data.password);
  let verification;
  try { verification = await ctx.adapters.validateEmail(data.email); }
  catch (error) {
    if (![502,503,504].includes(error.status)) throw error;
    verification = { result: 'unknown', exists: null, active: null };
  }
  await transaction(ctx, async session => {
    await ctx.db.collection('users').insertOne({ _id, name: data.name, email: data.email, passwordHash, role: 'client', active: true, emailVerified: false, activationStatus: 'pending', createdAt: now, updatedAt: now }, { session });
    await ctx.db.collection('clients').insertOne({ _id, run: data.run, birthDate: data.birthDate, sex: data.sex, phone: data.phone, address: data.address }, { session });
    await ctx.db.collection('emailValidations').insertOne({ userId: _id, ...verification, checkedAt: now }, { session });
    // El trabajador de correo emitirá el desafío cuando exista proveedor configurado.
    await ctx.db.collection('jobs').insertOne({ type: 'verify_email', resourceId: _id, status: 'queued', createdAt: now }, { session });
  });
  return result({ client: { id: _id.toHexString(), name: data.name, email: data.email, role: 'client', status: 'pending_verification', emailVerified: false } }, 201);
}
