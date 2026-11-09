import express from 'express';
import { randomBytes } from 'node:crypto';
import { systems, collectionOwner } from './registry.js';
import { authenticate, pack, unpack, serializeError } from './transport.js';
import { executeRepository } from './repository.js';
import { ensure } from '../lib/errors.js';
import { requestLogger } from '../privacy/logging.js';
import { processMetrics } from './metrics.js';

// Coordina las consultas y transacciones de MongoDB según el servicio que las solicita.
export function createStorage({ db, client, keys }) {
  const app = express(), transactions = new Map();
  app.use(requestLogger);
  app.use(authenticate(keys, ['entry',...Object.keys(systems)],'storage'), express.json({ limit: '16mb' }));
  app.get('/internal/health', async(req,res) => {
    await db.collection('reportingState').findOne({_id:'backfill-v1'});
    res.json({name:'storage',metrics:processMetrics()});
  });
  function record(ticket) {
    const value = transactions.get(ticket);
    ensure(value && value.expiresAt > Date.now(), 503, 'TRANSACTION_EXPIRED', 'La transacción privada venció.');
    return value;
  }
  function sequential(value, work) {
    const result = value.tail.then(work, work); value.tail = result.catch(() => {}); return result;
  }
  function partition(actor, request) {
    const input = request.args[0];
    if (request.collection === 'auditEvents') {
      ensure(request.method === 'insertOne', 403, 'AUDIT_APPEND_ONLY', 'La auditoría solo admite nuevos registros.');
    }
    if (request.collection === 'idempotency') {
      const allowed = { orders: 'S07', payments: 'S08', billing: 'S14' }[actor];
      ensure(allowed && input?.service === allowed, 403, 'DATA_AUTHORITY_DENIED', 'La operación de idempotencia pertenece a otro sistema.');
    }
    if (request.collection === 'jobs') {
      const type = input?.type, values = typeof type === 'string' ? [type] : type?.$in || [];
      const allowed = actor === 'clients' ? ['verify_email','activate_staff','activate_client','recover_password'] : actor === 'billing' ? ['issue_receipt','send_receipt'] : [];
      ensure(values.length && values.every(value => allowed.includes(value)), 403, 'DATA_AUTHORITY_DENIED', 'El trabajo pertenece a otro sistema.');
    }
  }
  app.post('/internal/transaction', async (req, res) => {
    const input = unpack(req.body.payload), actor = req.serviceActor;
    if (input.operation === 'begin') {
      const ticket = randomBytes(32).toString('hex'), session = client.startSession();
      session.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      transactions.set(ticket, { session, actor, state: 'active', expiresAt: Date.now() + 90000, tail: Promise.resolve() });
      return res.json({ payload: pack(ticket) });
    }
    const value = record(input.ticket);
    ensure(value.actor === actor, 403, 'TRANSACTION_OWNER_DENIED', 'Solo el iniciador controla la transacción.');
    await sequential(value, async () => {
      if (input.operation === 'commit' && value.state === 'active') { await value.session.commitTransaction(); value.state = 'committed'; }
      else if (input.operation === 'abort' && value.state === 'active') { await value.session.abortTransaction(); value.state = 'aborted'; }
      else if (input.operation === 'end') { if (value.state === 'active') await value.session.abortTransaction(); await value.session.endSession(); transactions.delete(input.ticket); }
      else ensure(['commit','abort'].includes(input.operation), 400, 'TRANSACTION_OPERATION_INVALID', 'Control de transacción inválido.');
    });
    res.json({ payload: pack(true) });
  });
  app.post('/internal/storage', async (req, res) => {
    const request = unpack(req.body.payload), actor = req.serviceActor;
    ensure(request.owner === actor && collectionOwner(request.collection, actor) === actor, 403, 'DATA_AUTHORITY_DENIED', 'El sistema no es propietario de estos datos.');
    partition(actor, request);
    if (!request.ticket) return res.json({ payload: pack(await executeRepository(db, request)) });
    const value = record(request.ticket);
    ensure(value.state === 'active', 409, 'TRANSACTION_CLOSED', 'La transacción no está activa.');
    const result = await sequential(value, () => executeRepository(db, request, value.session));
    res.json({ payload: pack(result) });
  });
  app.use((error, req, res, next) => res.status(error.status || ([11000,112].includes(error.code) ? 409 : 500)).json({ failure: serializeError(error) }));
  const cleanup = setInterval(() => {
    for (const [ticket, value] of transactions) if (value.expiresAt < Date.now()) {
      transactions.delete(ticket); sequential(value, async () => { if (value.state === 'active') await value.session.abortTransaction().catch(() => {}); await value.session.endSession(); });
    }
  }, 10000); cleanup.unref();
  return { app, async close() { clearInterval(cleanup); for (const value of transactions.values()) { if (value.state === 'active') await value.session.abortTransaction().catch(() => {}); await value.session.endSession(); } transactions.clear(); } };
}
