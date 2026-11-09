import { BSON } from 'mongodb';
import { ApiError } from '../lib/errors.js';
import { serviceCredentials } from '../integration/credentials.js';
import { privateFetch } from '../integration/private-http.js';

export const pack = value => BSON.serialize({ value }).toString('base64');
export const unpack = data => BSON.deserialize(Buffer.from(data, 'base64')).value;
export const serializeError = error => ({ name: error instanceof ApiError?'ApiError':'PrivateOperationError', status: error.status, code: error.code, message: error instanceof ApiError?error.message:'No se pudo completar la operación privada.', fields: error instanceof ApiError?error.fields:[], keyPattern: error.keyPattern, errorLabels: error.errorLabels || [] });
export function reviveError(value) {
  const error = value.status ? new ApiError(value.status, value.code, value.message, value.fields) : new Error(value.message);
  Object.assign(error, value); error.hasErrorLabel = label => value.errorLabels?.includes(label); return error;
}
// Comprueba el certificado y la credencial para identificar al servicio que realiza la llamada.
export function authenticate(keys, allowed, target) {
  return async (req, res, next) => {
    try {
      const actor = req.get('X-Sandwich-Caller'),authorization=req.get('X-Sandwich-Service-Authorization');
      if (!allowed.includes(actor) || !authorization?.startsWith('Bearer ')) throw new ApiError(401,'PRIVATE_SERVICE_AUTHENTICATION_REQUIRED','Se requiere una identidad técnica privada.');
      if(!req.socket.authorized || req.socket.getPeerCertificate?.().subject?.CN!==`${actor}.sandwichdv.internal`) throw new ApiError(401,'PRIVATE_SERVICE_CERTIFICATE_REQUIRED','El certificado no corresponde a la identidad técnica.');
      const claims=(await serviceCredentials(target)).verify(authorization.slice(7),target,req.originalUrl,req.method);
      if(claims.iss!==actor) throw new ApiError(401,'PRIVATE_SERVICE_AUTHENTICATION_REQUIRED','La identidad no corresponde a la credencial.');
      req.serviceActor = actor; req.serviceCredential=claims; next();
    } catch(error) { res.status(error.status || 401).json({error:{code:error.code || 'PRIVATE_SERVICE_AUTHENTICATION_REQUIRED',message:'La identidad técnica no autoriza esta solicitud.'}}); }
  };
}
export function createTransport({ actor, keys, urls, timeout = 2500, threshold = 3, cooldown = 10000, fetcher = fetch }) {
  const circuits = new Map();
  async function request(target, pathname, { method = 'POST', headers = {}, body, raw = false, timeoutMs = timeout, signal } = {}) {
    const now = Date.now(), state = circuits.get(target) || { failures: 0, openUntil: 0, probe: false };
    // Después de varios fallos, espera un momento antes de volver a consultar al mismo servicio.
    if (state.openUntil > now || (state.failures >= threshold && state.probe)) throw new ApiError(503, 'CIRCUIT_OPEN', 'Un sistema dependiente está temporalmente fuera de servicio.');
    if (state.failures >= threshold) state.probe = true;
    circuits.set(target, state);
    const requestSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]):AbortSignal.timeout(timeoutMs);
    try {
      const token=(await serviceCredentials(actor)).issue(target,pathname,method);
      const options={method,headers:{...headers,'X-Sandwich-Caller':actor,'X-Sandwich-Service-Authorization':`Bearer ${token}`},...(body!==undefined?{body:raw?body:JSON.stringify({payload:pack(body)})}:{}),signal:requestSignal,redirect:'manual'};
      const response=await (fetcher===fetch?privateFetch(actor,target,new URL(pathname,urls[target]),options):fetcher(new URL(pathname,urls[target]),options));
      const result = raw ? null : await response.json();
      const retryableConflict = result?.failure?.code === 112 || result?.failure?.errorLabels?.includes('TransientTransactionError');
      if (response.status >= 500 && !retryableConflict) {
        state.failures++; if (state.failures >= threshold) state.openUntil = Date.now() + cooldown;
      } else { state.failures = 0; state.openUntil = 0; }
      if (raw) return response;
      if (!response.ok) throw result.failure ? reviveError(result.failure) : new ApiError(response.status, result.error?.code || 'PRIVATE_SERVICE_ERROR', result.error?.message || 'Falló la comunicación interna.');
      return unpack(result.payload);
    } catch (error) {
      if (error.status || error.code === 11000 || error.errorLabels?.length) throw error;
      state.failures++; if (state.failures >= threshold) state.openUntil = Date.now() + cooldown;
      throw new ApiError(error.name === 'TimeoutError' || requestSignal.reason?.name==='TimeoutError' ? 504 : 503, 'PRIVATE_SERVICE_UNAVAILABLE', 'No se pudo completar la comunicación entre sistemas.');
    } finally { state.probe = false; }
  }
  return { request, rpc: (target, path, body) => request(target, path, { headers: { 'Content-Type': 'application/json' }, body }), circuits };
}
