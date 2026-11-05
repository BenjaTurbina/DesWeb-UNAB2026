import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { config } from '../config.js';
import { parse, oid } from '../lib/validation.js';
import { ensure, result } from '../lib/errors.js';
import { encrypt, decrypt } from '../lib/encryption.js';
import { hash } from '../lib/security.js';
import { transaction } from '../db.js';

export const cardDTO = card => ({ id: card._id.toHexString(), brand: card.brand, last4: card.last4, environment: 'integration', removalPending: Boolean(card.removalPending) });
export async function listCards(ctx) {
  const cards = await ctx.db.collection('savedPaymentMethods').find({ userId: ctx.user._id }).toArray();
  return result({ cards: cards.map(cardDTO), enrollmentAvailable: ctx.cards.configured(), environment: 'integration' });
}
export async function startEnrollment(ctx) {
  parse(z.strictObject({}), ctx.req.body);
  ensure(ctx.cards.configured(), 503, 'CARD_PROVIDER_UNAVAILABLE', 'La inscripción de tarjetas no está disponible por el momento.');
  const enrollment = await transaction(ctx, async session => {
    await ctx.db.collection('users').updateOne({ _id: ctx.user._id }, { $inc: { accountRevision: 1 } }, { session });
    ensure(!await ctx.db.collection('savedPaymentMethods').findOne({ userId: ctx.user._id }, { session }), 409, 'CARD_ALREADY_SAVED', 'Elimina tu tarjeta guardada antes de añadir otra.');
    await ctx.db.collection('cardEnrollments').updateMany({ userId: ctx.user._id, active: true, expiresAt: { $lte: new Date() } }, { $set: { active: false, status: 'expired' } }, { session });
    const existing = await ctx.db.collection('cardEnrollments').findOne({ userId: ctx.user._id, active: true }, { session });
    if (existing) return { ...existing, reused: true };
    const record = { _id: new ObjectId(), userId: ctx.user._id, username: ctx.user._id.toHexString(), active: true, status: 'starting', createdAt: new Date(), expiresAt: new Date(Date.now() + 12 * 60000) };
    await ctx.db.collection('cardEnrollments').insertOne(record, { session });
    return record;
  });
  if (!enrollment.reused) {
    try {
      const started = await ctx.cards.start({ username: enrollment.username, email: ctx.user.email, returnUrl: `${config.origin}/integrations/oneclick/return` });
      await ctx.db.collection('cardEnrollments').updateOne({ _id: enrollment._id }, { $set: { status: 'pending', tokenHash: hash(started.token), encryptedToken: encrypt(started.token), gatewayUrl: started.url } });
    } catch (error) {
      await ctx.db.collection('cardEnrollments').updateOne({ _id: enrollment._id }, { $set: { active: false, status: 'failed' } });
      throw error;
    }
  }
  const ready = await ctx.db.collection('cardEnrollments').findOne({ _id: enrollment._id });
  return result({ action: ready.status === 'pending' ? { type: 'redirect', url: `${config.origin}/integrations/oneclick/${enrollment._id.toHexString()}` } : null, status: ready.status }, ready.status === 'starting' ? 202 : 201);
}
export async function removeCard(ctx) {
  parse(z.strictObject({}), ctx.req.body);
  const _id = oid(ctx.req.params.cardId);
  const card = await ctx.db.collection('savedPaymentMethods').findOne({ _id, userId: ctx.user._id });
  ensure(card, 404, 'RESOURCE_NOT_FOUND', 'La tarjeta no está disponible.');
  await ctx.db.collection('savedPaymentMethods').updateOne({ _id, userId: ctx.user._id }, { $set: { removalPending: true } });
  await ctx.cards.remove({ reference: decrypt(card.encryptedReference), username: card.username });
  await ctx.db.collection('savedPaymentMethods').deleteOne({ _id, userId: ctx.user._id });
  return result({ removed: true });
}
export async function finishEnrollment(ctx, providerToken) {
  const enrollment = await ctx.db.collection('cardEnrollments').findOne({ tokenHash: hash(providerToken) });
  ensure(enrollment, 404, 'RESOURCE_NOT_FOUND', 'La inscripción no está disponible.');
  if (['completed', 'declined'].includes(enrollment.status)) return enrollment.status;
  ensure(enrollment.expiresAt > new Date(), 409, 'ENROLLMENT_EXPIRED', 'La inscripción venció. Inicia una nueva desde Mi cuenta.');
  const claim = await ctx.db.collection('cardEnrollments').updateOne({ _id: enrollment._id, status: 'pending' }, { $set: { status: 'processing' } });
  ensure(claim.modifiedCount === 1, 409, 'ENROLLMENT_PROCESSING', 'La inscripción ya se está comprobando.');
  const checked = await ctx.cards.finish(providerToken);
  if (!checked.approved) {
    await ctx.db.collection('cardEnrollments').updateOne({ _id: enrollment._id }, { $set: { status: 'declined', active: false }, $unset: { encryptedToken: '', gatewayUrl: '' } });
    return 'declined';
  }
  // La referencia tokenizada se cifra; el PAN y CVV nunca entran en la aplicación.
  ensure(/^\d{4}$/.test(checked.last4), 502, 'CARD_PROVIDER_ERROR', 'No se pudo comprobar la tarjeta.');
  await transaction(ctx, async session => {
    await ctx.db.collection('savedPaymentMethods').insertOne({ _id: enrollment._id, userId: enrollment.userId, username: enrollment.username, provider: 'oneclick_integration', encryptedReference: encrypt(checked.reference), brand: checked.brand, last4: checked.last4, createdAt: new Date() }, { session });
    await ctx.db.collection('cardEnrollments').updateOne({ _id: enrollment._id }, { $set: { status: 'completed', active: false }, $unset: { encryptedToken: '', gatewayUrl: '' } }, { session });
  });
  return 'completed';
}
