import { randomBytes, createHash, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { ensure } from './errors.js';
import { config } from '../config.js';

const scrypt = promisify(scryptCallback);
export const token = () => randomBytes(32).toString('hex');
export const hash = value => createHash('sha256').update(value).digest('hex');
export function equal(a, b) { return typeof a === 'string' && typeof b === 'string' && timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b))); }
export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt:${salt}:${key.toString('hex')}`;
}
export async function verifyPassword(password, stored) {
  const [, salt, expected] = (stored || '').split(':');
  const key = await scrypt(password, salt || 'dummy-salt-for-unknown-user', 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return expected ? equal(key.toString('hex'), expected) : false;
}
export function requireRoles(ctx, roles) {
  ensure(ctx.user, 401, 'AUTHENTICATION_REQUIRED', 'Inicia sesión para continuar.');
  ensure(ctx.user.active && ctx.user.emailVerified && ctx.user.activationStatus === 'ready', 403, 'ACCOUNT_NOT_READY', 'Tu cuenta debe estar habilitada y verificada.');
  ensure(roles.includes(ctx.user.role), 403, 'FORBIDDEN', 'Tu perfil no tiene permiso para esta operación.');
}
export async function sessionContext(req, res, db) {
  const sid = req.cookies?.sid;
  const session = typeof sid === 'string' ? await db.collection('sessions').findOne({ tokenHash: hash(sid), expiresAt: { $gt: new Date() } }) : null;
  const user = session?.userId ? await db.collection('users').findOne({ _id: session.userId }) : null;
  return { session, user, req, res };
}
export async function newSession(ctx, userId = null) {
  const sid = token(), csrfToken = token();
  const session = { tokenHash: hash(sid), csrfToken, csrfTokenHash: hash(csrfToken), userId, createdAt: new Date(), expiresAt: new Date(Date.now() + 8 * 3600000) };
  await ctx.db.collection('sessions').insertOne(session);
  if (ctx.session) await ctx.db.collection('sessions').deleteOne({ _id: ctx.session._id });
  ctx.session = session;
  ctx.res.cookie('sid', sid, { httpOnly: true, secure: config.production, sameSite: 'lax', path: '/', maxAge: 8 * 3600000 });
  return session;
}
export function csrf(ctx) {
  ensure(ctx.req.get('Origin') === config.origin, 403, 'CSRF_INVALID', 'El origen de la solicitud no es válido.');
  ensure(ctx.session && equal(ctx.req.get('X-CSRF-Token'), ctx.session.csrfToken), 403, 'CSRF_INVALID', 'Actualiza la página y vuelve a intentarlo.');
}
export function internal(ctx, purpose) {
  const expected = process.env[`${purpose.toUpperCase()}_SERVICE_TOKEN`];
  const value = ctx.req.get('Authorization');
  ensure(expected && expected.length >= 32 && equal(value, `Bearer ${expected}`), 401, 'SERVICE_AUTHENTICATION_REQUIRED', 'Se requiere una identidad interna autorizada.');
  ctx.serviceIdentity = purpose;
}
