import { ObjectId } from 'mongodb';
import { parse, registration } from '../../lib/validation.js';
import { accountReady, hashPassword } from '../../lib/security.js';
import { ensure, result } from '../../lib/errors.js';
import { transaction } from '../../db.js';
import { queueVerification } from '../../account/email-verification.js';

export default async function registrarCliente(ctx) {
  ensure(!accountReady(ctx.user), 403, 'ANONYMOUS_REQUIRED', 'El autorregistro requiere una sesión anónima.');
  const data = parse(registration, ctx.req.body);
  const _id = new ObjectId(), now = new Date();
  const passwordHash = await hashPassword(data.password);
  let verification;
  try { verification = await ctx.adapters.validateEmail(data.email); }
  catch (error) {
    if (![502,503,504].includes(error.status)) throw error;
    verification = { result: 'unknown', exists: null, active: null };
  }
  const user={ _id, name: data.name, email: data.email, passwordHash, role: 'client', active: true, emailVerified: false, activationStatus: 'pending', createdAt: now, updatedAt: now };
  // Guarda la cuenta, el perfil y la solicitud de verificación dentro de la misma transacción.
  const request=await transaction(ctx, async session => {
    await ctx.db.collection('users').insertOne(user, { session });
    await ctx.db.collection('clients').insertOne({ _id, run: data.run, birthDate: data.birthDate, sex: data.sex, phone: data.phone, address: data.address }, { session });
    await ctx.db.collection('emailValidations').insertOne({ userId: _id, ...verification, checkedAt: now }, { session });
    return queueVerification(ctx,user,session);
  });
  return result({ client: { id: _id.toHexString(), name: data.name, email: data.email, role: 'client', status: 'pending_verification', emailVerified: false }, verification:request }, 201);
}
