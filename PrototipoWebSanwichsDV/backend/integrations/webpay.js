import { z } from 'zod';
import { ApiError, ensure } from '../lib/errors.js';
import { encrypt } from '../lib/encryption.js';
import { hash } from '../lib/security.js';
import { config } from '../config.js';

// Las transacciones se envían al ambiente de pruebas de Webpay.
const base = 'https://webpay3gint.transbank.cl/rswebpaytransaction/api/webpay/v1.2/transactions';
const commerceCode = '597055555532';
// Estas credenciales son públicas y solo sirven para transacciones de prueba.
const integrationKey = '579B532A7440BB0C9079DED94D31EA1615BACEB56610332264630D42D0A36B1C';
async function call(method, suffix = '', body) {
  let response;
  try {
    response = await fetch(`${base}${suffix}`, { method, headers: { 'Tbk-Api-Key-Id': commerceCode, 'Tbk-Api-Key-Secret': integrationKey, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10000), redirect: 'error' });
  } catch (error) { throw new ApiError(error.name === 'TimeoutError' ? 504 : 503, 'PAYMENT_VERIFICATION_PENDING', 'La pasarela no respondió a tiempo. El pago queda pendiente de comprobación.'); }
  ensure(response.ok, 502, 'UPSTREAM_INVALID_RESPONSE', 'Webpay no pudo completar la operación.');
  try { return await response.json(); } catch { throw new ApiError(502, 'UPSTREAM_INVALID_RESPONSE', 'Webpay devolvió una respuesta inválida.'); }
}
export async function startWebpay(payment) {
  ensure(!config.production, 503, 'INTEGRATION_ONLY', 'Esta integración se utiliza únicamente para pruebas.');
  const attempt=payment.startAttempts || 1;
  ensure(Number.isInteger(attempt) && attempt>=1 && attempt<1296,503,'PAYMENT_START_RETRY_LIMIT','No se pudo preparar el pago después de varios intentos.');
  // Cada preparación nueva tiene su referencia; el intento local y su pedido siguen siendo los mismos.
  const reference = payment._id.toHexString() + (attempt>1?attempt.toString(36).padStart(2,'0'):''),gatewayExpiresAt=new Date(Date.now()+5*60000);
  const raw = await call('POST', '', { buy_order: reference, session_id: reference, amount: payment.amount, return_url: `${config.origin}/integrations/webpay/return` });
  const parsed = z.object({ token: z.string().min(10).max(256), url: z.url() }).safeParse(raw);
  ensure(parsed.success, 502, 'UPSTREAM_INVALID_RESPONSE', 'Webpay devolvió una respuesta inválida.');
  const { token, url } = parsed.data;
  ensure(new URL(url).origin === 'https://webpay3gint.transbank.cl', 502, 'UPSTREAM_INVALID_RESPONSE', 'Destino de Webpay no autorizado.');
  return { provider: 'webpay_integration', reference, redirectUrl: `${config.origin}/integrations/webpay/${payment._id.toHexString()}`, providerTokenHash: hash(token), encryptedProviderToken: encrypt(token), gatewayUrl: url,gatewayExpiresAt };
}
export async function verifyWebpay(payment, input) {
  ensure(payment.providerTokenHash === hash(input.providerToken), 409, 'PAYMENT_MISMATCH', 'El token no corresponde a este intento de pago.');
  const suffix = `/${encodeURIComponent(input.providerToken)}`;
  // Consultar primero permite recuperar una confirmación previa sin volver a confirmarla.
  let raw = await call('GET', suffix);
  if (raw.status === 'INITIALIZED' && !input.readOnly && payment.active!==false) raw = await call('PUT', suffix, {});
  const parsed = z.object({ buy_order: z.string(), amount: z.number().int().nonnegative(), status: z.string(), response_code: z.number().optional() }).safeParse(raw);
  ensure(parsed.success, 502, 'UPSTREAM_INVALID_RESPONSE', 'Webpay devolvió una respuesta inválida.');
  const data = parsed.data;
  const approved = data.status === 'AUTHORIZED' && data.response_code === 0;
  const declined = ['FAILED', 'REVERSED', 'NULLIFIED'].includes(data.status) || (data.status==='INITIALIZED' && data.response_code !== undefined && data.response_code !== 0);
  return { reference: data.buy_order, status: approved ? 'approved' : declined ? 'declined' : 'pending', amount: data.amount, currency: 'CLP',providerStatus:data.status };
}
