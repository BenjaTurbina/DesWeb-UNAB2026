import { z } from 'zod';
import { parse, email } from '../../lib/validation.js';
import { result } from '../../lib/errors.js';

export default async function solicitarRecuperacion(ctx) {
  const data = parse(z.strictObject({ email }), ctx.req.body);
  const user = await ctx.db.collection('users').findOne({ email: data.email });
  if (user) {
    const request = { userId: user._id, status: 'queued', createdAt: new Date(), expiresAt: new Date(Date.now() + 3600000) };
    const inserted = await ctx.db.collection('recoveryRequests').insertOne(request);
    await ctx.db.collection('jobs').insertOne({ type: 'recover_password', resourceId: inserted.insertedId, userId: user._id, status: 'queued', createdAt: new Date() });
  }
  // La respuesta es la misma exista o no la cuenta, para no revelar correos registrados.
  return result({ message: 'Si existe una cuenta asociada a ese correo, recibirás instrucciones para recuperar tu contraseña.' }, 202);
}
