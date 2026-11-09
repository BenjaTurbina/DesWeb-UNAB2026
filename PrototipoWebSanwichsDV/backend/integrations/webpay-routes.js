import express from 'express';
import { hash, sessionContext, requireRoles } from '../lib/security.js';
import { decrypt } from '../lib/encryption.js';
import { oid } from '../lib/validation.js';
import { ensure } from '../lib/errors.js';
import confirmarPago from '../services/interno/s13-confirmar-pago.js';
import { inspectAttempt, webpayLinkExpired } from '../domain/payment-attempts.js';

const escape = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
export function webpayRoutes(app, { db, client, adapters, resolveSession }) {
  const returnHandler = async (req, res) => {
    const input = req.method === 'POST' ? req.body : req.query;
    const interrupted=typeof input?.TBK_TOKEN==='string';
    const providerToken = input?.token_ws || input?.TBK_TOKEN;
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer');
    if (typeof providerToken !== 'string' || providerToken.length > 256) {
      return res.status(200).type('html').send('<html lang="es"><meta charset="utf-8"><title>Pago pendiente</title><p>El pago fue interrumpido o requiere comprobación. No se ha confirmado una venta.</p><a href="/checkout.html">Volver al pedido</a></html>');
    }
    const payment = await db.collection('payments').findOne({ provider: 'webpay_integration', providerTokenHash: hash(providerToken) });
    ensure(payment, 404, 'RESOURCE_NOT_FOUND', 'El intento de pago no está disponible.');
    if(interrupted) await inspectAttempt({db,client,adapters},payment._id,{abort:true});
    // El resultado se consulta a Webpay desde el servidor antes de mostrar el estado del pago.
    const response = await confirmarPago({ db, client, adapters, readOnlyPayment:interrupted, serviceIdentity: 'payment', req: { params: { paymentId: payment._id.toHexString() }, body: { providerEventId: `${interrupted?'abort':'webpay'}:${hash(providerToken)}`, providerToken } } });
    const state = response.data.payment.status;
    const message = state === 'approved' ? 'Webpay confirmó el pago de prueba.' : state === 'declined' ? 'Webpay informó que el pago fue rechazado.' : 'El pago sigue pendiente de confirmación.';
    res.type('html').send(`<html lang="es"><meta charset="utf-8"><title>Resultado del pago</title><h1>${interrupted && state==='declined'?'El intento de pago fue interrumpido. Puedes volver al pedido e intentarlo nuevamente.':message}</h1><p>Ambiente de integración: no se realizan cobros reales.</p><a href="/checkout.html">Volver al pedido</a> · <a href="/Pedir.html">Volver a la tienda</a></html>`);
  };
  app.get('/integrations/webpay/return', returnHandler);
  app.post('/integrations/webpay/return', express.urlencoded({ extended: false, limit: '4kb' }), returnHandler);
  app.get('/integrations/webpay/:paymentId', async (req, res) => {
    // El servicio de clientes comprueba la sesión antes de continuar con el pago.
    const context = resolveSession ? await resolveSession(req) : await sessionContext(req, res, db);
    requireRoles(context, ['client']);
    const payment = await db.collection('payments').findOne({ _id: oid(req.params.paymentId), clientId: context.user._id, provider: 'webpay_integration' });
    ensure(payment?.encryptedProviderToken, 404, 'RESOURCE_NOT_FOUND', 'El intento de pago no está disponible.');
    const order = await db.collection('orders').findOne({ _id: payment.orderId });
    ensure(order?.status === 'pending_payment' && (!order.paymentExpiresAt || order.paymentExpiresAt > new Date()), 409, 'ORDER_STATE_CONFLICT', 'El pedido ya no admite continuar al pago.');
    if(payment.status!=='pending' || payment.active===false || webpayLinkExpired(payment)) return res.set('Cache-Control','no-store').type('html').send('<html lang="es"><meta charset="utf-8"><title>Renovar pago de prueba</title><p>Este enlace de pago terminó o venció. Vuelve al pedido para comprobar su estado y obtener un nuevo intento cuando corresponda.</p><a href="/checkout.html">Volver al pedido</a></html>');
    const opened=await db.collection('payments').updateOne({_id:payment._id,active:true,status:'pending'},{$set:{gatewayOpenedAt:new Date()}});
    ensure(opened.matchedCount===1,409,'PAYMENT_ATTEMPT_CLOSED','El intento cambió de estado. Vuelve al pedido antes de continuar.');
    const token = decrypt(payment.encryptedProviderToken);
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer').type('html').send(`<html lang="es"><meta charset="utf-8"><title>Webpay de prueba</title><p>Continuar al ambiente de pruebas de Webpay. No se cobrará dinero real.</p><form method="post" action="${escape(payment.gatewayUrl)}"><input type="hidden" name="token_ws" value="${escape(token)}"><button type="submit">Abrir Webpay de prueba</button></form></html>`);
  });
}
