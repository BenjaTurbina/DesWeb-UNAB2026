import { z } from 'zod';
import { parse, email, password } from '../../lib/validation.js';
import { newSession, verifyPassword,hashPassword,passwordNeedsUpgrade } from '../../lib/security.js';
import { ensure, result } from '../../lib/errors.js';

export default async function iniciarSesion(ctx) {
  const data = parse(z.strictObject({ email, password }), ctx.req.body);
  const user = await ctx.db.collection('users').findOne({ email: data.email });
  // Comprueba la contraseña y que la cuenta esté habilitada antes de crear la sesión.
  const valid = await verifyPassword(data.password, user?.passwordHash);
  ensure(user && valid, 401, 'INVALID_CREDENTIALS', 'Correo o contraseña incorrectos.');
  ensure(user.active && user.emailVerified && user.activationStatus === 'ready', 403, 'ACCOUNT_NOT_READY', 'Tu cuenta aún no está habilitada o verificada.');
  if(passwordNeedsUpgrade(user.passwordHash)) await ctx.db.collection('users').updateOne({_id:user._id,passwordHash:user.passwordHash},{$set:{passwordHash:await hashPassword(data.password),passwordUpgradedAt:new Date()}});
  const session = await newSession(ctx, user._id);
  return result({ authenticated: true, user: { id: user._id.toHexString(), name: user.name, role: user.role }, csrfToken: session.csrfToken });
}
