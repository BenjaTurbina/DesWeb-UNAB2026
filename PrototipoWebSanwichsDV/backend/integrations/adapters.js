import { z } from 'zod';
import { ApiError, ensure } from '../lib/errors.js';
import { startWebpay, verifyWebpay } from './webpay.js';
import { createHash } from 'node:crypto';

// Reúne las llamadas a los proveedores de correo, pagos y boletas.
async function call(prefix, operation, body, schema) {
  const endpoint = process.env[`${prefix}_ADAPTER_URL`];
  const secret = process.env[`${prefix}_ADAPTER_TOKEN`];
  ensure(endpoint && secret, 503, 'INTEGRATION_NOT_CONFIGURED', 'Esta integración aún no está configurada.');
  const base = new URL(endpoint);
  ensure(base.protocol === 'https:', 503, 'INTEGRATION_NOT_CONFIGURED', 'El adaptador debe usar HTTPS.');
  let response;
  try {
    response = await fetch(new URL(operation, base.href.endsWith('/') ? base.href : `${base.href}/`), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(prefix === 'GEOCODING' ? 2000 : 7000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` }, body: JSON.stringify(body)
    });
  } catch (error) { throw new ApiError(error.name === 'TimeoutError' ? 504 : 503, error.name === 'TimeoutError' ? 'UPSTREAM_TIMEOUT' : 'SERVICE_UNAVAILABLE', 'No se pudo comprobar el resultado con el proveedor.'); }
  ensure(response.ok, 502, 'UPSTREAM_INVALID_RESPONSE', 'El proveedor no pudo completar la solicitud.');
  const raw = await response.text();
  ensure(raw.length <= 1000000, 502, 'UPSTREAM_INVALID_RESPONSE', 'Respuesta de proveedor inválida.');
  let data;
  try { data = schema.parse(JSON.parse(raw)); }
  catch { throw new ApiError(502, 'UPSTREAM_INVALID_RESPONSE', 'Respuesta de proveedor inválida.'); }
  return data;
}
const paymentStart = z.object({ provider: z.string().min(1), reference: z.string().min(1), redirectUrl: z.url() });
const paymentVerification = z.object({ reference: z.string(), status: z.enum(['pending', 'approved', 'declined']), amount: z.number().int().nonnegative(), currency: z.literal('CLP') });
export const adapters = {
  issueReceipt: body => call('RECEIPT', 'issue', body, z.object({ number: z.string().min(1), documentUrl: z.url().refine(value => value.startsWith('https:')), issuedAt: z.iso.datetime() })),
  paymentConfigured: () => process.env.PAYMENT_PROVIDER === 'webpay_integration' || Boolean(process.env.PAYMENT_ADAPTER_URL && process.env.PAYMENT_ADAPTER_TOKEN),
  paymentStartRecovery: () => process.env.PAYMENT_PROVIDER === 'webpay_integration' ? 'redirect_only' : process.env.PAYMENT_START_IDEMPOTENT === 'true' ? 'idempotent' : 'manual',
  paymentStartProvider: () => process.env.PAYMENT_PROVIDER === 'webpay_integration' ? 'webpay_integration' : 'adapter:' + createHash('sha256').update(process.env.PAYMENT_ADAPTER_URL || '').digest('hex'),
  async startPayment(payment) {
    if (process.env.PAYMENT_PROVIDER === 'webpay_integration') return startWebpay(payment);
    const value = await call('PAYMENT', 'start', { paymentId: payment._id.toHexString(), orderId: payment.orderId.toHexString(), amount: payment.amount, currency: payment.currency, method: payment.paymentMethod, idempotencyKey: payment._id.toHexString() }, paymentStart);
    const url = new URL(value.redirectUrl);
    const origins = (process.env.PAYMENT_REDIRECT_ORIGINS || '').split(',');
    ensure(url.protocol === 'https:' && origins.includes(url.origin), 502, 'UPSTREAM_INVALID_RESPONSE', 'La dirección de la pasarela no está autorizada.');
    return value;
  },
  verifyPayment: (payment, input) => payment.provider === 'webpay_integration' ? verifyWebpay(payment, input) : call('PAYMENT', 'verify', { paymentId: payment._id.toHexString(), reference: payment.providerReference, providerEventId: input.providerEventId, providerToken: input.providerToken }, paymentVerification),
  async validateEmail(email) {
    if (!process.env.EMAIL_ADAPTER_URL) return { result: 'unknown', exists: null, active: null };
    return call('EMAIL', 'validate', { email }, z.object({ result: z.enum(['valid', 'invalid', 'unknown']), exists: z.boolean().nullable(), active: z.boolean().nullable() }).refine(v => v.result !== 'valid' || (v.exists === true && v.active === true)));
  },
  geocode: address => {
    ensure(process.env.GEOCODING_ADAPTER_URL && process.env.GEOCODING_ADAPTER_TOKEN,422,'DELIVERY_LOCATION_REQUIRED','Valida tu dirección en Mi cuenta, o valida una dirección alternativa para este pedido.');
    return call('GEOCODING', 'locate', { address, country: 'CL' }, z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), commune: z.string(), province: z.string(), region: z.string(), verified: z.literal(true) }));
  }
};
