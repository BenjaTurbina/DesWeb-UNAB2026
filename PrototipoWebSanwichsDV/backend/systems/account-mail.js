import express from 'express';
import { ObjectId } from 'mongodb';
import { config } from '../config.js';
import { token, hash, hashPassword } from '../lib/security.js';
import { encrypt, decrypt } from '../lib/encryption.js';
import { ensure } from '../lib/errors.js';
import { transaction } from '../db.js';
import { sendEmail } from '../integrations/resend.js';

export async function prepareAccountEmail(ctx, job) {
  const user = await ctx.db.collection('users').findOne({ _id: job.userId || job.resourceId });
  ensure(user, 404, 'RESOURCE_NOT_FOUND', 'La cuenta no está disponible.');
  if (job.type === 'verify_email' && user.emailVerified && user.activationStatus === 'ready') return;
  ensure(new Date(job.createdAt).getTime() + 3600000 > Date.now(), 410, 'CHALLENGE_EXPIRED', 'La solicitud de cuenta venció.');
  ensure(process.env.INTEGRATION_DELIVERY_ENABLED === 'true', 503, 'INTEGRATION_NOT_CONFIGURED', 'El envío de integraciones está pendiente de habilitación.');
  const filter = { jobId: job._id, email: user.email, generation: job.generation || job.createdAt };
  let challenge = await ctx.db.collection('accountChallenges').findOne(filter);
  if (challenge?.status === 'used') return;
  if (!challenge) {
    const value = token();
    challenge = { _id: new ObjectId(), ...filter, userId: user._id, purpose: job.type, tokenHash: hash(value), encryptedToken: encrypt(value), status: 'pending', createdAt: new Date(), expiresAt: new Date(Date.now() + 3600000) };
    await ctx.db.collection('accountChallenges').insertOne(challenge);
  }
  ensure(challenge.expiresAt > new Date(), 409, 'CHALLENGE_EXPIRED', 'La solicitud de cuenta venció.');
  const url = `${config.origin}/integrations/accounts/${decrypt(challenge.encryptedToken)}`;
  await sendEmail({ to: user.email, subject: job.type === 'recover_password' ? 'Recupera tu cuenta de SandwichDV' : 'Confirma tu cuenta de SandwichDV', text: `Continúa tu solicitud de cuenta en este enlace de un solo uso (válido por una hora): ${url}`, idempotencyKey: `account:${challenge._id}` });
}
const page = content => `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Mi cuenta · SandwichDV</title><link rel="stylesheet" href="/admin.css"><main class="admin-access"><section class="panel">${content}</section></main></html>`;
export function accountMailRoutes(app, { db, client }) {
  app.get('/integrations/accounts/:token', async (req, res) => {
    ensure(/^[a-f0-9]{64}$/.test(req.params.token), 404, 'RESOURCE_NOT_FOUND', 'El enlace no está disponible.');
    const challenge = await db.collection('accountChallenges').findOne({ tokenHash: hash(req.params.token), status: 'pending', expiresAt: { $gt: new Date() } });
    ensure(challenge, 410, 'CHALLENGE_EXPIRED', 'El enlace venció o ya fue utilizado.');
    const password = challenge.purpose === 'verify_email' ? '' : '<div class="field"><label for="newPassword">Nueva contraseña</label><input id="newPassword" type="password" name="password" autocomplete="new-password" minlength="8" maxlength="128" required></div>';
    res.set('Cache-Control','no-store').set('Referrer-Policy','no-referrer').type('html').send(page(`<h1>Confirma tu solicitud</h1><form method="post">${password}<button class="button button-primary" type="submit">Confirmar</button></form>`));
  });
  app.post('/integrations/accounts/:token', express.urlencoded({ extended: false, limit: '4kb' }), async (req, res) => {
    ensure(req.get('Origin') === config.origin, 403, 'CSRF_INVALID', 'El origen no es válido.');
    const challenge = await db.collection('accountChallenges').findOne({ tokenHash: hash(req.params.token), status: 'pending', expiresAt: { $gt: new Date() } });
    ensure(challenge, 410, 'CHALLENGE_EXPIRED', 'El enlace venció o ya fue utilizado.');
    let passwordHash;
    if (challenge.purpose !== 'verify_email') {
      ensure(typeof req.body.password === 'string' && req.body.password.length >= 8 && req.body.password.length <= 128, 422, 'VALIDATION_ERROR', 'La contraseña debe contener entre 8 y 128 caracteres.');
      passwordHash = await hashPassword(req.body.password);
    }
    await transaction({ db, client }, async session => {
      const claimed = await db.collection('accountChallenges').updateOne({ _id: challenge._id, status: 'pending', expiresAt: { $gt: new Date() } }, { $set: { status: 'used', usedAt: new Date() }, $unset: { encryptedToken: '' } }, { session });
      ensure(claimed.modifiedCount, 410, 'CHALLENGE_EXPIRED', 'El enlace ya fue utilizado.');
      const user = await db.collection('users').findOne({ _id: challenge.userId, email: challenge.email }, { session });
      ensure(user, 409, 'ACCOUNT_CHANGED', 'La cuenta cambió después de esta solicitud.');
      await db.collection('users').updateOne({ _id: user._id }, { $set: { ...(passwordHash ? { passwordHash } : {}), emailVerified: true, activationStatus: 'ready', updatedAt: new Date() } }, { session });
      await db.collection('sessions').deleteMany({ userId: user._id }, { session });
    });
    res.set('Cache-Control','no-store').type('html').send(page('<h1>Solicitud completada</h1><p>Ya puedes iniciar sesión si tu cuenta tiene acceso habilitado.</p><a class="button button-primary" href="/Pedir.html">Volver a la tienda</a>'));
  });
}
