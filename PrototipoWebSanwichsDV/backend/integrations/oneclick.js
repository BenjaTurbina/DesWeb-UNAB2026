import { z } from 'zod';
import { config } from '../config.js';
import { ApiError, ensure } from '../lib/errors.js';

const base = 'https://webpay3gint.transbank.cl/rswebpaytransaction/api/oneclick/v1.2/inscriptions';
// Credenciales públicas oficiales, exclusivamente para el ambiente de integración.
const headers = { 'Content-Type': 'application/json', 'Tbk-Api-Key-Id': '597055555541', 'Tbk-Api-Key-Secret': '579B532A7440BB0C9079DED94D31EA1615BACEB56610332264630D42D0A36B1C' };
async function call(method, suffix = '', body) {
  ensure(!config.production && process.env.PAYMENT_PROVIDER === 'webpay_integration', 503, 'CARD_PROVIDER_UNAVAILABLE', 'Las tarjetas guardadas solo están habilitadas en el ambiente de pruebas.');
  let response;
  try { response = await fetch(base + suffix, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10000), redirect: 'error' }); }
  catch { throw new ApiError(503, 'CARD_PROVIDER_UNAVAILABLE', 'No se pudo comprobar la operación con el proveedor. Vuelve a intentarlo.'); }
  if (method === 'DELETE' && [204, 404].includes(response.status)) return null;
  ensure(response.ok, 502, 'CARD_PROVIDER_ERROR', 'El proveedor no pudo completar la operación de la tarjeta.');
  try { return await response.json(); } catch { throw new ApiError(502, 'CARD_PROVIDER_ERROR', 'Respuesta de inscripción inválida.'); }
}
export const cardProvider = {
  configured: () => !config.production && process.env.PAYMENT_PROVIDER === 'webpay_integration',
  async start({ username, email, returnUrl }) {
    ensure(email.length <= 100, 422, 'VALIDATION_ERROR', 'El correo excede el largo permitido por el proveedor de tarjetas.');
    const raw = await call('POST', '', { username, email, response_url: returnUrl });
    const checked = z.object({ token: z.string().min(10).max(256), url_webpay: z.url() }).safeParse(raw);
    ensure(checked.success && new URL(checked.data.url_webpay).origin === 'https://webpay3gint.transbank.cl', 502, 'CARD_PROVIDER_ERROR', 'Destino de inscripción inválido.');
    return { token: checked.data.token, url: checked.data.url_webpay };
  },
  async finish(token) {
    const raw = await call('PUT', '/' + encodeURIComponent(token), {});
    const checked = z.object({ response_code: z.number().int(), tbk_user: z.string().min(1).max(256).optional(), card_type: z.string().min(1).max(30).optional(), card_number: z.string().max(30).optional() }).safeParse(raw);
    ensure(checked.success, 502, 'CARD_PROVIDER_ERROR', 'Respuesta de inscripción inválida.');
    if (checked.data.response_code !== 0) return { approved: false };
    const { tbk_user, card_type, card_number } = checked.data;
    const last4 = card_number?.slice(-4);
    ensure(tbk_user && card_type && /^\d{4}$/.test(last4 || ''), 502, 'CARD_PROVIDER_ERROR', 'La tarjeta no pudo verificarse.');
    return { approved: true, reference: tbk_user, brand: card_type, last4 };
  },
  remove: ({ reference, username }) => call('DELETE', '', { tbk_user: reference, username })
};
