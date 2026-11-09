// Recibe el regreso de la inscripción de una tarjeta y permite continuar una inscripción pendiente.
import express from 'express';
import { finishEnrollment } from '../account/cards.js';
import { sessionContext, requireRoles } from '../lib/security.js';
import { decrypt } from '../lib/encryption.js';
import { oid } from '../lib/validation.js';
import { ensure } from '../lib/errors.js';

const escape = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
export function oneclickRoutes(app, dependencies) {
  const { db } = dependencies;
  const returned = async (req, res) => {
    const input = req.method === 'POST' ? req.body : req.query;
    const providerToken = input?.TBK_TOKEN;
    ensure(typeof providerToken === 'string' && providerToken.length <= 256, 400, 'VALIDATION_ERROR', 'No se recibió una inscripción válida.');
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer');
    try {
      const state = await finishEnrollment(dependencies, providerToken);
      res.redirect(303, `/Pedir.html?account=cards&card=${state === 'completed' ? 'added' : 'declined'}`);
    } catch (error) {
      if (error.status && [409, 502, 503].includes(error.status)) return res.redirect(303, `/Pedir.html?account=cards&card=${error.code === 'ENROLLMENT_PROCESSING' ? 'pending' : 'declined'}`);
      throw error;
    }
  };
  app.get('/integrations/oneclick/return', returned);
  app.post('/integrations/oneclick/return', express.urlencoded({ extended: false, limit: '4kb' }), returned);
  app.get('/integrations/oneclick/:enrollmentId', async (req, res) => {
    const ctx = await sessionContext(req, res, db); requireRoles(ctx, ['client']);
    const enrollment = await db.collection('cardEnrollments').findOne({ _id: oid(req.params.enrollmentId), userId: ctx.user._id, status: 'pending', expiresAt: { $gt: new Date() } });
    ensure(enrollment, 404, 'RESOURCE_NOT_FOUND', 'La inscripción no está disponible.');
    const providerToken = decrypt(enrollment.encryptedToken);
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer').type('html').send(`<html lang="es"><meta charset="utf-8"><title>Añadir tarjeta de prueba</title><p>Inscripción en el ambiente de pruebas de Transbank. Usa únicamente una tarjeta de prueba.</p><form method="post" action="${escape(enrollment.gatewayUrl)}"><input type="hidden" name="TBK_TOKEN" value="${escape(providerToken)}"><button type="submit">Continuar en Transbank de pruebas</button></form><a href="/Pedir.html?account=cards">Volver a Mi cuenta</a></html>`);
  });
}
