import { randomBytes, createHash, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { ensure } from './errors.js';
import { config } from '../config.js';
import { SecretProvider } from '../gateway/secret-provider.js';
import { hash as argonHash,verify as argonVerify,parseOptions,Algorithm } from '@node-rs/argon2';
import { sessionLifetimeMs } from '../privacy/policy.js';

const scrypt = promisify(scryptCallback);
export const token = () => randomBytes(32).toString('hex');
export const hash = value => createHash('sha256').update(value).digest('hex');
export function equal(a, b) { return typeof a === 'string' && typeof b === 'string' && timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b))); }
// Convierte la contraseña en un hash antes de guardarla.
export async function hashPassword(password) {
  return argonHash(password,{algorithm:Algorithm.Argon2id,memoryCost:65536,timeCost:3,parallelism:1,outputLen:32,salt:randomBytes(16)});
}
export async function verifyPassword(password, stored) {
  if(typeof stored==='string' && stored.startsWith('$argon2id$')) {try {return await argonVerify(stored,password);} catch {return false;}}
  const [,salt,expected]=(stored || '').split(':');
  if(/^scrypt:[a-f\d]{32}:[a-f\d]{128}$/i.test(stored || '')) {
    const key=await scrypt(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});return equal(key.toString('hex'),expected);
  }
  await hashPassword(password);return false;
}
export function passwordNeedsUpgrade(stored) {
  try {const options=parseOptions(stored);return options.algorithm!==Algorithm.Argon2id || options.memoryCost<65536 || options.timeCost<3 || options.saltLen<16;} catch {return true;}
}
export const accountReady = user => Boolean(user?.active && user.emailVerified && user.activationStatus === 'ready');
// Comprueba que exista una sesión de usuario y que su rol esté permitido.
export function requireRoles(ctx, roles) {
  ensure(ctx.user, 401, 'AUTHENTICATION_REQUIRED', 'Inicia sesión para continuar.');
  ensure(accountReady(ctx.user), 403, 'ACCOUNT_NOT_READY', 'Tu cuenta debe estar habilitada y verificada.');
  ensure(roles.includes(ctx.user.role), 403, 'FORBIDDEN', 'Tu perfil no tiene permiso para esta operación.');
}
// Busca la sesión asociada a la cookie y comprueba que siga vigente.
export async function sessionContext(req, res, db) {
  const secretProvider = await SecretProvider.local();
  const sid = secretProvider.readSession(req.cookies?.sid);
  let session = sid ? await db.collection('sessions').findOne({ tokenHash: hash(sid.sid), expiresAt: { $gt: new Date() } }) : null;
  if(session?.createdAt) {
    const maximum=new Date(session.createdAt.getTime()+sessionLifetimeMs);
    if(maximum<=new Date()) session=null;
    else if(session.expiresAt>maximum) {await db.collection('sessions').updateOne({_id:session._id},{$set:{expiresAt:maximum}});session.expiresAt=maximum;}
  }
  if (sid?.legacy && session?.signingVersion === 1) session = null;
  if(sid?.legacy && secretProvider.legacyRevokedBefore && (!session?.createdAt || session.createdAt.getTime()<secretProvider.legacyRevokedBefore)) session=null;
  const user = session?.userId ? await db.collection('users').findOne({ _id: session.userId }) : null;
  return { session, user, req, res, secretProvider };
}
// Crea una sesión nueva y su token de formulario; la sesión anterior deja de usarse.
export async function newSession(ctx, userId = null) {
  const secretProvider = ctx.secretProvider || await SecretProvider.local();
  const sid = token(), csrfToken = secretProvider.csrfToken(sid);
  const session = { tokenHash: hash(sid), csrfToken, csrfTokenHash: hash(csrfToken), signingVersion:1, userId, createdAt: new Date(), expiresAt: new Date(Date.now() + sessionLifetimeMs) };
  await ctx.db.collection('sessions').insertOne(session);
  if (ctx.session) await ctx.db.collection('sessions').deleteOne({ _id: ctx.session._id });
  ctx.session = session;
  ctx.secretProvider = secretProvider;
  ctx.res.cookie('sid', secretProvider.signSession(sid,session.expiresAt), { httpOnly: true, secure: config.production || config.origin.startsWith('https:'), sameSite: 'strict', path: '/', maxAge: sessionLifetimeMs });
  return session;
}
// Comprueba el origen y el token para aceptar cambios enviados desde la sesión actual.
export function csrf(ctx) {
  ensure(ctx.req.get('Origin') === config.origin, 403, 'CSRF_INVALID', 'El origen de la solicitud no es válido.');
  ensure(ctx.session && equal(ctx.req.get('X-CSRF-Token'), ctx.session.csrfToken), 403, 'CSRF_INVALID', 'Actualiza la página y vuelve a intentarlo.');
  if (ctx.session.csrfToken.startsWith('v1.') && !ctx.sessionVerifiedByClients) {
    const sid = ctx.secretProvider?.readSession(ctx.req.cookies?.sid);
    ensure(sid && ctx.secretProvider.verifyCsrf(ctx.req.get('X-CSRF-Token'),sid.sid),403,'CSRF_INVALID','El token no corresponde a esta sesión.');
  }
}
// Comprueba la credencial de las operaciones que solo realizan los servicios internos.
export function internal(ctx, purpose) {
  const expected = process.env[`${purpose.toUpperCase()}_SERVICE_TOKEN`];
  const value = ctx.req.get('Authorization');
  ensure(expected && expected.length >= 32 && equal(value, `Bearer ${expected}`), 401, 'SERVICE_AUTHENTICATION_REQUIRED', 'Se requiere una identidad interna autorizada.');
  ctx.serviceIdentity = purpose;
}
