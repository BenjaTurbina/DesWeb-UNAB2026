import express from 'express';
import { createApp } from '../app.js';
import { systems, dependencies, collectionOwner, eventTargets } from './registry.js';
import { authenticate, pack, unpack, serializeError, createTransport } from './transport.js';
import { remoteDatabase, remoteClient, dependencyWriteAllowed } from './repository.js';
import { ensure } from '../lib/errors.js';
import { consumeEvent, startWorker } from './worker.js';
import { stockCommand } from './stock.js';
import { adapters as defaultAdapters } from '../integrations/adapters.js';
import { oid } from '../lib/validation.js';
import { transaction } from '../db.js';

function minimumData(collection, caller, result) {
  if (!result) return result;
  const values = Array.isArray(result) ? result : [result];
  for (const item of values) {
    if (typeof item !== 'object') continue;
    if (collection === 'users') {
      for (const key of Object.keys(item)) if (!['_id','name','email','role','active','emailVerified','activationStatus'].includes(key)) delete item[key];
      if (caller !== 'orders') { delete item.name; delete item.email; }
    }
    if (collection === 'clients') { delete item.run; delete item.birthDate; delete item.sex; }
    if (collection === 'orders' && caller === 'inventory') for (const key of Object.keys(item)) if (!['_id','status','paymentId'].includes(key)) delete item[key];
    if (collection === 'orders' && caller === 'payments') { delete item.contact; delete item.delivery; }
    if (collection === 'orders' && caller === 'dispatch') {
      delete item.amounts; delete item.clientId; delete item.quoteId;
      if (item.contact) delete item.contact.email;
      if (item.items) item.items = item.items.map(({ productId, name, quantity }) => ({ productId, name, quantity }));
    }
  }
  return result;
}
export function createPrivateSystem({ name, keys, urls, adapters = defaultAdapters, cards, workers = true }) {
  ensure(systems[name], 500, 'SYSTEM_UNKNOWN', 'Sistema no definido.');
  const transport = createTransport({ actor: name, keys, urls });
  const db = remoteDatabase(name, transport), client = remoteClient(transport);
  const context = { db, client, transport, system: name, adapters, dependencies: { stock: input => transport.rpc('inventory', '/internal/stock', input) } };
  const app = express();
  app.use(authenticate(keys, ['entry', ...Object.keys(systems)]));
  app.use('/internal', express.json({ limit: '16mb' }));
  app.get('/internal/health', (req, res) => res.json({ name, pid: process.pid, services: systems[name].services }));
  app.post('/internal/repository', async (req, res) => {
    const request = unpack(req.body.payload), caller = req.serviceActor;
    ensure(collectionOwner(request.collection, name) === name && dependencies[caller]?.[name]?.includes(request.collection), 403, 'DEPENDENCY_DENIED', 'Este sistema no tiene acceso a la dependencia solicitada.');
    ensure(dependencyWriteAllowed(caller, request.collection, request.method, request.args), 403, 'DATA_AUTHORITY_DENIED', 'La escritura no está permitida por el contrato interno.');
    if (request.collection === 'orders' && request.args[1]?.$set?.status === 'payment_confirmed') {
      const current = await transport.rpc('storage', '/internal/storage', { owner: name, collection: 'orders', method: 'findOne', args: [request.args[0]], ticket: request.ticket });
      ensure(current && current.status !== 'cancelled', 409, 'ORDER_STATE_CONFLICT', 'Un pedido anulado no pasa a preparación.');
    }
    const value = await transport.rpc('storage', '/internal/storage', { ...request, owner: name });
    res.json({ payload: pack(minimumData(request.collection, caller, value)) });
  });
  if (name === 'inventory') app.post('/internal/stock', async (req, res) => {
    ensure(['orders','payments'].includes(req.serviceActor), 403, 'DEPENDENCY_DENIED', 'La reserva requiere un sistema autorizado.');
    const input = unpack(req.body.payload);
    ensure(['reserve','release','consume'].includes(input.operation) && input.ticket, 400, 'STOCK_COMMAND_INVALID', 'La reserva requiere una transacción activa.');
    const result = await stockCommand(db, input, { ticket: input.ticket });
    res.json({ payload: pack(result) });
  });
  if (name === 'inventory') app.post('/internal/stock-config', async (req, res) => {
    ensure(req.serviceActor === 'entry', 403, 'DEPENDENCY_DENIED', 'La configuración requiere la herramienta local autorizada.');
    const input = unpack(req.body.payload), productId = oid(input.productId), branchId = oid(input.branchId);
    ensure(Number.isSafeInteger(input.quantity) && input.quantity >= 0, 422, 'VALIDATION_ERROR', 'Indica unidades disponibles enteras y no negativas.');
    const result = await transaction({ db, client }, async session => {
      ensure(await db.collection('products').findOne({ _id: productId }, { session }) && await db.collection('branches').findOne({ _id: branchId }, { session }), 404, 'RESOURCE_NOT_FOUND', 'El producto o la sucursal no existen.');
      return db.collection('inventoryLevels').findOneAndUpdate({ _id: `${branchId}:${productId}` }, { $set: { productId, branchId, quantity: input.quantity, updatedAt: new Date() }, $setOnInsert: { reserved: 0 } }, { upsert: true, returnDocument: 'after', session });
    });
    res.json({ payload: pack(result) });
  });
  app.post('/internal/events', async (req, res) => {
    const event = unpack(req.body.payload);
    ensure(event.source === req.serviceActor && event.source === event.type?.split('.')[0] && event.targets?.includes(name) && eventTargets[event.type]?.includes(name), 403, 'EVENT_SOURCE_INVALID', 'Origen de evento no autorizado.');
    await consumeEvent(context, event); res.json({ payload: pack(true) });
  });
  app.use(createApp({ db, client, adapters, cards, rateLimits: false, system: name, systemDependencies: { stock: input => transport.rpc('inventory', '/internal/stock', input) } }));
  app.use((error, req, res, next) => res.status(error.status || 500).json({ failure: serializeError(error) }));
  const stopWorker = workers ? startWorker(context) : () => {};
  return { app, db, client, transport, close: stopWorker };
}
