import { ApiError, ensure } from '../lib/errors.js';

// Preparado para el trabajador de correo de la siguiente fase. No se ejecuta al arrancar.
export async function sendEmail({ to, subject, text, idempotencyKey }) {
  const apiKey = process.env.RESEND_API_KEY;
  ensure(apiKey && process.env.EMAIL_PROVIDER === 'resend', 503, 'INTEGRATION_NOT_CONFIGURED', 'Falta configurar la cuenta gratuita de Resend.');
  let response;
  try {
    response = await fetch('https://api.resend.com/emails', { method: 'POST', signal: AbortSignal.timeout(7000), redirect: 'error', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey }, body: JSON.stringify({ from: process.env.EMAIL_FROM || 'onboarding@resend.dev', to: [to], subject, text }) });
  } catch { throw new ApiError(503, 'EMAIL_DELIVERY_PENDING', 'No se pudo comprobar el envío del correo.'); }
  ensure(response.ok, response.status === 429 ? 429 : 502, 'EMAIL_DELIVERY_PENDING', 'El proveedor no aceptó el envío; revisa la configuración y la cuota gratuita.');
  const value = await response.json();
  ensure(typeof value.id === 'string', 502, 'UPSTREAM_INVALID_RESPONSE', 'Respuesta de correo inválida.');
  return { status: 'sent', providerMessageId: value.id };
}
