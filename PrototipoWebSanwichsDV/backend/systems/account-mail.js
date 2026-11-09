import express from 'express';
import { ObjectId } from 'mongodb';
import { config } from '../config.js';
import { token, hash, hashPassword } from '../lib/security.js';
import { encrypt, decrypt } from '../lib/encryption.js';
import { ensure } from '../lib/errors.js';
import { transaction } from '../db.js';
import { sendEmail, accountEmailEnabled } from '../integrations/mail.js';
import { deliverVerificationCode } from '../account/email-verification.js';

// Prepara el enlace de activación o recuperación y lo envía al correo de la cuenta.
export async function prepareAccountEmail(ctx, job) {
  if(job.type==='verify_email' && job.verificationMode==='code') return deliverVerificationCode(ctx,job);
  const user = await ctx.db.collection('users').findOne({ _id: job.userId || job.resourceId });
  ensure(user, 404, 'RESOURCE_NOT_FOUND', 'La cuenta no está disponible.');
  if (job.type === 'verify_email' && user.emailVerified && user.activationStatus === 'ready') return;
  ensure(new Date(job.createdAt).getTime() + 3600000 > Date.now(), 410, 'CHALLENGE_EXPIRED', 'La solicitud de cuenta venció.');
  ensure(accountEmailEnabled(), 503, 'INTEGRATION_NOT_CONFIGURED', 'El envío de correo está pendiente de habilitación.');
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
  await (ctx.adapters?.sendEmail || sendEmail)({ to: user.email, subject: job.type === 'recover_password' ? 'Recupera tu cuenta de SandwichDV' : 'Confirma tu cuenta de SandwichDV', text: `Continúa tu solicitud de cuenta en este enlace de un solo uso (válido por una hora): ${url}`, idempotencyKey: `account:${challenge._id}` });
}
const page = (content, passwordForm = false) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Mi cuenta · SandwichDV</title><link rel="stylesheet" href="/admin.css">${passwordForm ? '<script src="/cuenta_confirmacion.js" defer></script>' : ''}</head><body><main class="admin-access"><section class="panel">${content}</section></main></body></html>`;

function showConfirmationForm(res, challenge, error = '', status = 200) {
  const needsPassword = challenge.purpose !== 'verify_email';
  const passwordFields = needsPassword ? `
    <div class="field"><label for="newPassword">Nueva contraseña</label><input id="newPassword" type="password" name="password" autocomplete="new-password" minlength="8" maxlength="128" aria-describedby="passwordHelp" required><small id="passwordHelp">Entre 8 y 128 caracteres.</small></div>
    <div class="field"><label for="confirmPassword">Repite la nueva contraseña</label><input id="confirmPassword" type="password" name="passwordConfirmation" autocomplete="new-password" minlength="8" maxlength="128" aria-describedby="passwordMatchError" required></div>
    <button id="togglePasswords" class="text-button account-password-toggle" type="button" aria-controls="newPassword confirmPassword" aria-pressed="false" hidden>Mostrar contraseñas</button>
    <p id="passwordMatchError" class="field-error" role="status" aria-live="polite" hidden></p>` : '';
  // Los errores vuelven a mostrar el formulario sin copiar las contraseñas a la respuesta.
  const content = `<h1>${challenge.purpose === 'recover_password' ? 'Cambia tu contraseña' : 'Confirma tu solicitud'}</h1>${needsPassword ? '<p>Escribe tu nueva contraseña dos veces para confirmar que sea correcta.</p>' : ''}${error ? `<p class="field-error account-password-error" role="alert">${error}</p>` : ''}<form id="accountConfirmationForm" method="post">${passwordFields}<button class="button button-primary" type="submit">Confirmar</button></form>`;
  // Conserva el origen al enviar el formulario, sin incluir el token del enlace en el Referer.
  return res.status(status).set('Cache-Control', 'no-store').set('Referrer-Policy', 'strict-origin').type('html').send(page(content, needsPassword));
}
export function accountMailRoutes(app, { db, client }) {
  app.get('/integrations/accounts/:token', async (req, res) => {
    ensure(/^[a-f0-9]{64}$/.test(req.params.token), 404, 'RESOURCE_NOT_FOUND', 'El enlace no está disponible.');
    const challenge = await db.collection('accountChallenges').findOne({ tokenHash: hash(req.params.token), status: 'pending', expiresAt: { $gt: new Date() } });
    ensure(challenge, 410, 'CHALLENGE_EXPIRED', 'El enlace venció o ya fue utilizado.');
    return showConfirmationForm(res, challenge);
  });
  app.post('/integrations/accounts/:token', express.urlencoded({ extended: false, limit: '4kb' }), async (req, res) => {
    ensure(req.get('Origin') === config.origin, 403, 'CSRF_INVALID', 'El origen no es válido.');
    const challenge = await db.collection('accountChallenges').findOne({ tokenHash: hash(req.params.token), status: 'pending', expiresAt: { $gt: new Date() } });
    ensure(challenge, 410, 'CHALLENGE_EXPIRED', 'El enlace venció o ya fue utilizado.');
    let passwordHash;
    if (challenge.purpose !== 'verify_email') {
      if (typeof req.body.password !== 'string' || req.body.password.length < 8 || req.body.password.length > 128) return showConfirmationForm(res, challenge, 'La contraseña debe contener entre 8 y 128 caracteres.', 422);
      // Se comprueba también aquí por si el formulario se envía sin JavaScript.
      if (typeof req.body.passwordConfirmation !== 'string' || req.body.password !== req.body.passwordConfirmation) return showConfirmationForm(res, challenge, 'Las contraseñas no coinciden. Vuelve a ingresarlas.', 422);
      passwordHash = await hashPassword(req.body.password);
    }
    await transaction({ db, client }, async session => {
      const claimed = await db.collection('accountChallenges').updateOne({ _id: challenge._id, status: 'pending', expiresAt: { $gt: new Date() } }, { $set: { status: 'used', usedAt: new Date() }, $unset: { encryptedToken: '' } }, { session });
      ensure(claimed.modifiedCount, 410, 'CHALLENGE_EXPIRED', 'El enlace ya fue utilizado.');
      const user = await db.collection('users').findOne({ _id: challenge.userId, email: challenge.email }, { session });
      ensure(user, 409, 'ACCOUNT_CHANGED', 'La cuenta cambió después de esta solicitud.');
      if (challenge.purpose === 'activate_client') ensure(user.role === 'client' && await db.collection('clients').findOne({ _id: user._id }, { session }), 409, 'CLIENT_PROFILE_MISSING', 'La cuenta no tiene un perfil de cliente.');
      await db.collection('users').updateOne({ _id: user._id }, { $set: { ...(passwordHash ? { passwordHash } : {}), emailVerified: true, activationStatus: 'ready', updatedAt: new Date() } }, { session });
      await db.collection('sessions').deleteMany({ userId: user._id }, { session });
    });
    res.set('Cache-Control','no-store').type('html').send(page('<h1>Solicitud completada</h1><p>Ya puedes iniciar sesión si tu cuenta tiene acceso habilitado.</p><a class="button button-primary" href="/Pedir.html">Volver a la tienda</a>'));
  });
}
