import { BSON } from 'mongodb';
import { ApiError } from '../lib/errors.js';
import { equal } from '../lib/security.js';

export const pack = value => BSON.serialize({ value }).toString('base64');
export const unpack = data => BSON.deserialize(Buffer.from(data, 'base64')).value;
export const serializeError = error => ({ name: error.name, status: error.status, code: error.code, message: error.message, fields: error.fields, keyPattern: error.keyPattern, errorLabels: error.errorLabels || [] });
export function reviveError(value) {
  const error = value.status ? new ApiError(value.status, value.code, value.message, value.fields) : new Error(value.message);
  Object.assign(error, value); error.hasErrorLabel = label => value.errorLabels?.includes(label); return error;
}
export function authenticate(keys, allowed) {
  return (req, res, next) => {
    const actor = req.get('X-Sandwich-Caller');
    if (!allowed.includes(actor) || !equal(req.get('X-Sandwich-Service-Key'), keys[actor])) return res.status(401).json({ error: { code: 'PRIVATE_SERVICE_AUTHENTICATION_REQUIRED', message: 'Se requiere una identidad técnica privada.' } });
    req.serviceActor = actor; next();
  };
}
export function createTransport({ actor, keys, urls, timeout = 2500, threshold = 3, cooldown = 10000, fetcher = fetch }) {
  const circuits = new Map();
  async function request(target, pathname, { method = 'POST', headers = {}, body, raw = false, timeoutMs = timeout } = {}) {
    const now = Date.now(), state = circuits.get(target) || { failures: 0, openUntil: 0, probe: false };
    if (state.openUntil > now || (state.failures >= threshold && state.probe)) throw new ApiError(503, 'CIRCUIT_OPEN', 'Un sistema dependiente está temporalmente fuera de servicio.');
    if (state.failures >= threshold) state.probe = true;
    circuits.set(target, state);
    try {
      const response = await fetcher(new URL(pathname, urls[target]), { method, headers: { ...headers, 'X-Sandwich-Caller': actor, 'X-Sandwich-Service-Key': keys[actor] }, ...(body !== undefined ? { body: raw ? body : JSON.stringify({ payload: pack(body) }) } : {}), signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
      if (response.status >= 500) {
        state.failures++; if (state.failures >= threshold) state.openUntil = Date.now() + cooldown;
      } else { state.failures = 0; state.openUntil = 0; }
      if (raw) return response;
      const result = await response.json();
      if (!response.ok) throw result.failure ? reviveError(result.failure) : new ApiError(response.status, result.error?.code || 'PRIVATE_SERVICE_ERROR', result.error?.message || 'Falló la comunicación interna.');
      return unpack(result.payload);
    } catch (error) {
      if (error.status || error.code === 11000 || error.errorLabels?.length) throw error;
      state.failures++; if (state.failures >= threshold) state.openUntil = Date.now() + cooldown;
      throw new ApiError(error.name === 'TimeoutError' ? 504 : 503, 'PRIVATE_SERVICE_UNAVAILABLE', 'No se pudo completar la comunicación entre sistemas.');
    } finally { state.probe = false; }
  }
  return { request, rpc: (target, path, body) => request(target, path, { headers: { 'Content-Type': 'application/json' }, body }), circuits };
}
