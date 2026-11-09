import { ensure, ApiError } from '../lib/errors.js';
import { encrypt, decrypt } from '../lib/encryption.js';
import { withPaymentLease } from './payment-attempts.js';

const retryDelay = attempts => Math.min(60000, 1000 * 2 ** Math.min(Math.max(0, attempts - 1), 6));
const errorCode = error => typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code) ? error.code : 'PAYMENT_START_UNAVAILABLE';
const unprepared = payment => payment.status === 'pending' && payment.active !== false && !payment.action && !payment.encryptedProviderToken && !payment.confirmationRequestedAt;

export function paymentStartPolicy(adapters) {
  const mode = adapters.paymentStartRecovery?.() || 'manual';
  ensure(['redirect_only', 'idempotent', 'manual'].includes(mode), 503, 'PAYMENT_START_POLICY_INVALID', 'La recuperación del proveedor de pagos no está configurada correctamente.');
  return { startRecoveryMode: mode, ...(adapters.paymentStartProvider ? { startProvider: adapters.paymentStartProvider() } : {}) };
}

async function saveReceived(ctx, payment, started) {
  const update = { $set: { encryptedStartResult: encrypt(JSON.stringify(started)), startState: 'received', startRetryAt: new Date() } };
  // Reintenta guardar la misma respuesta local, sin volver a llamar al proveedor.
  for (let attempt = 0; ; attempt++) {
    try {
      const saved = await ctx.db.collection('payments').updateOne({ _id: payment._id, processingLease: payment.processingLease }, update);
      ensure(saved.matchedCount === 1, 409, 'PAYMENT_CHECK_PENDING', 'La preparación del pago cambió. Vuelve a consultar el pedido.');
      return;
    } catch (error) { if (attempt >= 1 || error.status) throw error; }
  }
}

async function prepare(ctx, payment, background) {
  if (!unprepared(payment)) return { payment, started: false };
  const order = await ctx.db.collection('orders').findOne({ _id: payment.orderId });
  if (!order || order.status !== 'pending_payment' || order.paymentExpiresAt && order.paymentExpiresAt <= new Date()) {
    // Cierra el intento local sin afirmar que el proveedor rechazó o devolvió dinero.
    await ctx.db.collection('payments').updateOne({ _id: payment._id, processingLease: payment.processingLease }, {
      $set: { active: false, startState: 'closed', closedReason: 'order_closed_before_start', closedAt: new Date() },
      $unset: { encryptedStartResult: '', startRetryAt: '' }
    });
    if (!background) throw new ApiError(409, 'ORDER_STATE_CONFLICT', 'El pedido venció o ya no admite preparar un pago.');
    return { payment: { ...payment, active: false }, started: false };
  }
  if (!ctx.adapters.paymentConfigured()) {
    await ctx.db.collection('payments').updateOne({ _id: payment._id, processingLease: payment.processingLease }, { $set: { startRetryAt: new Date(Date.now() + 60000) } });
    if (!background) throw new ApiError(503, 'INTEGRATION_NOT_CONFIGURED', 'La pasarela de pagos aún no está configurada.');
    return { payment, started: false };
  }
  const received = Boolean(payment.encryptedStartResult);
  const first = payment.startState === 'queued' && !payment.startAttempts;
  const mode = payment.startRecoveryMode || 'manual';
  const sameProvider = !payment.startProvider || payment.startProvider === ctx.adapters.paymentStartProvider?.();
  const retryAllowed = sameProvider && ['redirect_only', 'idempotent'].includes(mode);
  if (!sameProvider || !received && !first && !retryAllowed) {
    await ctx.db.collection('payments').updateOne({ _id: payment._id, processingLease: payment.processingLease }, {
      $set: { startState: 'uncertain', startRetryAt: new Date(Date.now() + 60000), startLastError: sameProvider ? 'PAYMENT_START_UNCERTAIN' : 'PAYMENT_PROVIDER_CHANGED' }
    });
    if (!background) throw new ApiError(503, 'PAYMENT_START_UNCERTAIN', 'El proveedor no permite repetir este inicio con seguridad. El intento necesita comprobación; no se abrirá otro pago automáticamente.');
    return { payment, started: false };
  }
  if (!received && payment.startRetryAt > new Date()) return { payment, started: false };
  let stored = received;
  try {
    let started;
    if (received) started = JSON.parse(decrypt(payment.encryptedStartResult));
    else {
      // La reserva persistente permite que solo una solicitud prepare este intento.
      const attempts = (payment.startAttempts || 0) + 1;
      const reserved = await ctx.db.collection('payments').updateOne({ _id: payment._id, processingLease: payment.processingLease }, {
        $set: { startState: 'starting', startAttempts: attempts, startRequestedAt: new Date(), startRetryAt: new Date(Date.now() + 60000) }
      });
      ensure(reserved.matchedCount === 1, 409, 'PAYMENT_CHECK_PENDING', 'La preparación del pago cambió. Vuelve a consultar el pedido.');
      payment = { ...payment, startAttempts: attempts };
      started = await ctx.adapters.startPayment(payment);
      ensure(typeof started?.provider === 'string' && started.provider && typeof started.reference === 'string' && started.reference && typeof started.redirectUrl === 'string', 502, 'UPSTREAM_INVALID_RESPONSE', 'El proveedor no devolvió una continuación de pago válida.');
      await saveReceived(ctx, payment, started);
      stored = true;
    }
    const secrets = started.encryptedProviderToken ? { encryptedProviderToken: started.encryptedProviderToken, providerTokenHash: started.providerTokenHash, gatewayUrl: started.gatewayUrl, ...(started.gatewayExpiresAt ? { gatewayExpiresAt: new Date(started.gatewayExpiresAt) } : {}) } : {};
    const fields = { provider: started.provider, providerReference: started.reference, action: { type: 'redirect', url: started.redirectUrl }, verificationPending: false, startState: 'ready', ...secrets };
    const changed = await ctx.db.collection('payments').updateOne({ _id: payment._id, processingLease: payment.processingLease, active: true, status: 'pending' }, {
      $set: fields, $unset: { encryptedStartResult: '', startRetryAt: '', startLastError: '' }
    });
    ensure(changed.matchedCount === 1, 409, 'PAYMENT_CHECK_PENDING', 'El intento cambió durante la preparación. Actualiza el pedido.');
    const currentOrder = await ctx.db.collection('orders').findOne({ _id: payment.orderId });
    const continuationAllowed = currentOrder?.status === 'pending_payment' && (!currentOrder.paymentExpiresAt || currentOrder.paymentExpiresAt > new Date());
    return { payment: { ...payment, ...fields }, started: true, continuationAllowed };
  } catch (error) {
    await ctx.db.collection('payments').updateOne({ _id: payment._id, processingLease: payment.processingLease, startState: { $ne: 'ready' } }, {
      $set: { startState: stored ? 'received' : retryAllowed ? 'retryable' : 'uncertain', startLastError: errorCode(error), startRetryAt: new Date(Date.now() + retryDelay(payment.startAttempts || 1)) }
    });
    throw error;
  }
}

export async function ensurePaymentStarted(ctx, paymentId, { background = false } = {}) {
  const current = await ctx.db.collection('payments').findOne({ _id: paymentId });
  ensure(current, 404, 'RESOURCE_NOT_FOUND', 'El intento de pago no está disponible.');
  if (!unprepared(current)) return { payment: current, started: false };
  try { return await withPaymentLease(ctx, paymentId, payment => prepare(ctx, payment, background)); }
  catch (error) {
    if (error.code !== 'PAYMENT_CHECK_PENDING') throw error;
    return { payment: await ctx.db.collection('payments').findOne({ _id: paymentId }), started: false };
  }
}

export async function recoverPaymentStarts(ctx) {
  const pending = await ctx.db.collection('payments').find({
    status: 'pending', active: true, action: null, encryptedProviderToken: { $exists: false }, confirmationRequestedAt: { $exists: false },
    $or: [{ startRetryAt: { $exists: false } }, { startRetryAt: { $lte: new Date() } }]
  }).sort({ startRetryAt: 1, createdAt: 1 }).limit(10).toArray();
  for (const payment of pending) {
    try { await ensurePaymentStarted(ctx, payment._id, { background: true }); }
    catch { /* El estado y la fecha del próximo intento quedan guardados en el pago. */ }
  }
}
