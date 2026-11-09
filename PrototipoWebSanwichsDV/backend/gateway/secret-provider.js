import { createHmac, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { root } from '../config.js';
import { ensure } from '../lib/errors.js';
import { serviceCredentials } from '../integration/credentials.js';
import { maintainGatewaySecrets } from './hmac-secrets.js';
import { readVersionedJSON } from '../lib/versioned-json.js';

const digest = value => createHash('sha256').update(value).digest('hex');
const same = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string') return false; const left=Buffer.from(a),right=Buffer.from(b); return left.length === right.length && timingSafeEqual(left,right); };
let localProvider;
export class SecretProvider {
  #keys;
  #file;
  constructor(keys,identity=null,file=null) {
    if(keys) for (const purpose of ['session','csrf','context']) ensure(/^[a-f\d]{64}$/i.test(keys?.[purpose] || ''), 500, 'GATEWAY_SECRET_INVALID', 'La configuración privada del gateway no es válida.');
    ensure(keys || identity,500,'GATEWAY_SECRET_INVALID','Se requiere un verificador de integración.');
    this.#keys = { ...keys };
    Object.defineProperty(this,'identity',{value:identity});
    this.#file=file;
  }
  static local() {
    localProvider ??= (async () => {
      const actor=process.env.SANDWICH_SYSTEM_NAME || 'entry',identity=await serviceCredentials(actor);
      if(!['entry','clients','graphql'].includes(actor)) return new SecretProvider(null,identity);
      const file = path.join(root,'.local','gateway-secrets.json');
      await fs.mkdir(path.dirname(file), { recursive: true });
      try { await fs.access(file); }
      catch {
        const keys = Object.fromEntries(['session','csrf','context'].map(purpose => [purpose, randomBytes(32).toString('hex')]));
        try { await fs.writeFile(file,JSON.stringify(keys),{ flag:'wx', mode:0o600 }); }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
      }
      await maintainGatewaySecrets(file);
      return new SecretProvider(JSON.parse(await fs.readFile(file,'utf8')),identity,file);
    })().catch(error => { localProvider = null; throw error; });
    return localProvider;
  }
  #mac(purpose, value) { return createHmac('sha256',Buffer.from(this.#keys[purpose],'hex')).update(value).digest('base64url'); }
  #refresh() { if(this.#file) this.#keys=readVersionedJSON(this.#file); }
  #matches(purpose,value,signature,now=Date.now()) {
    return [this.#keys[purpose],...(this.#keys.previous?.[purpose] || []).filter(item=>item.validUntil>now).map(item=>item.value)].some(key=>same(signature,createHmac('sha256',Buffer.from(key,'hex')).update(value).digest('base64url')));
  }
  get legacyRevokedBefore() { this.#refresh();return this.#keys.legacyRevokedBefore || 0; }
  signSession(sid, expiresAt) {
    this.#refresh();
    const value = `v1.${sid}.${Math.floor(expiresAt.getTime()/1000)}`;
    return `${value}.${this.#mac('session',value)}`;
  }
  readSession(cookie, now = Date.now()) {
    this.#refresh();
    if (typeof cookie !== 'string' || cookie.length > 256) return null;
    // Las sesiones anteriores conservan su revocación y vencimiento persistidos.
    if (/^[a-f\d]{64}$/i.test(cookie)) return { sid: cookie, legacy: true };
    const parts = cookie.split('.');
    if (parts.length !== 4 || parts[0] !== 'v1' || !/^[a-f\d]{64}$/i.test(parts[1]) || !/^\d{10}$/.test(parts[2])) return null;
    if (!this.#matches('session',parts.slice(0,3).join('.'),parts[3],now) || Number(parts[2])*1000 <= now) return null;
    return { sid: parts[1], legacy: false };
  }
  csrfToken(sid) { this.#refresh();const nonce = randomBytes(24).toString('base64url'); return `v1.${nonce}.${this.#mac('csrf',`${sid}.${nonce}`)}`; }
  verifyCsrf(value, sid) { this.#refresh();const parts = typeof value === 'string' && value.length <= 128 ? value.split('.') : []; return parts.length === 3 && parts[0] === 'v1' && /^[\w-]{32}$/.test(parts[1]) && this.#matches('csrf',`${sid}.${parts[1]}`,parts[2]); }
  contextHeaders({ target, method, pathname, body, cookie = '', user = null, requestId, now = Date.now() }) {
    const claims = { target, method, pathname, bodyHash: digest(body || ''), cookieHash: digest(cookie), userId: user?._id?.toHexString?.() || user?.id || null, role: user?.role || null, requestId, issuedAt: now, expiresAt: now+30000 };
    const encoded = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return { 'X-Sandwich-Context': this.identity ? this.identity.signContext(claims) : `${encoded}.${this.#mac('context',encoded)}`, 'X-Request-Id': requestId, ...(claims.userId ? { 'X-User-Id': claims.userId, 'X-User-Role': claims.role } : {}) };
  }
  verifyContext(req, target, now = Date.now()) {
    const value = req.get('X-Sandwich-Context');
    ensure(typeof value === 'string' && value.length <= 4096,401,'GATEWAY_CONTEXT_REQUIRED','Se requiere un contexto firmado por el gateway.');
    let claims;
    if(this.identity) claims=this.identity.verifyContext(value);
    else {
      const [encoded, signature, extra] = value.split('.');
      ensure(!extra && same(signature,this.#mac('context',encoded)),401,'GATEWAY_CONTEXT_INVALID','El contexto del gateway no es válido.');
      try { claims = JSON.parse(Buffer.from(encoded,'base64url').toString('utf8')); } catch { /* Se rechaza abajo. */ }
    }
    const body = ['GET','HEAD'].includes(req.method) || req.body === undefined ? '' : Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body);
    ensure(claims && claims.target === target && claims.method === req.method && claims.pathname === req.originalUrl && claims.bodyHash === digest(body) && claims.cookieHash === digest(req.get('Cookie') || '') && Number.isSafeInteger(claims.issuedAt) && Number.isSafeInteger(claims.expiresAt) && claims.issuedAt <= now+2000 && claims.expiresAt > now && claims.expiresAt-claims.issuedAt <= 30000 && typeof claims.requestId === 'string' && /^[a-f\d-]{36}$/i.test(claims.requestId),401,'GATEWAY_CONTEXT_INVALID','El contexto no corresponde a la solicitud o ya venció.');
    ensure((req.get('X-User-Id') || null) === claims.userId && (req.get('X-User-Role') || null) === claims.role,401,'GATEWAY_IDENTITY_INVALID','La identidad no corresponde al contexto firmado.');
    return claims;
  }
}
