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
import { sessionContext } from '../lib/security.js';
import { grpcAdapter,grpcPorts } from '../integration/grpc.js';
import { requestLogger } from '../privacy/logging.js';
import { checkBulkStock } from '../integration/stock-query.js';
import { processMetrics } from './metrics.js';
import { verifiedLocation, searchInput } from '../geocoding/service.js';
import { parse } from '../lib/validation.js';
import { z } from 'zod';

// Limita los campos que otro servicio puede recibir según la información que necesita.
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
    if (collection === 'orders' && caller === 'payments') { delete item.contact; item.delivery = item.delivery?.deliveredAt ? { deliveredAt: item.delivery.deliveredAt } : undefined; }
    if(collection==='orders' && caller==='billing') {delete item.delivery;if(item.contact) delete item.contact.phone;}
    if (collection === 'orders' && caller === 'dispatch') {
      delete item.amounts; delete item.clientId; delete item.quoteId;
      if (item.contact) delete item.contact.email;
      if (item.items) item.items = item.items.map(({ productId, name, quantity }) => ({ productId, name, quantity }));
    }
  }
  return result;
}
// Prepara las rutas internas y las tareas que corresponden a cada servicio.
export function createPrivateSystem({ name, keys, urls, adapters = defaultAdapters, cards, workers = true }) {
  ensure(systems[name], 500, 'SYSTEM_UNKNOWN', 'Sistema no definido.');
  const transport = createTransport({ actor: name, keys, urls });
  const grpc=grpcAdapter(name,Number(process.env.SYSTEM_PORT_BASE || 3100));
  const db = remoteDatabase(name, transport), client = remoteClient(transport);
  const systemDependencies={
    stock: input => input.operation==='reserve' && name==='orders' ? grpc.reserve(input) : transport.rpc('inventory','/internal/stock',input),
    ...(name==='orders'?{checkStock:input=>grpc.checkStock(input),validatedLocation:input=>transport.rpc('clients','/internal/address-location',input)}:{}),
    ...(name!=='clients'?{sessionContext:req=>transport.rpc('clients','/internal/access-context',{sid:req.cookies?.sid || ''})}:{})
  };
  const context = { db, client, transport, system: name, adapters, dependencies: systemDependencies };
  const app = express();
  app.use(requestLogger);
  app.use(authenticate(keys, ['entry','graphql', ...Object.keys(systems)],name));
  app.use('/internal', express.json({ limit: '16mb' }));
  app.get('/internal/health', (req, res) => res.json({ name, pid: process.pid, services: systems[name].services,metrics:processMetrics(),...(['inventory','dispatch'].includes(name)?{grpc:{port:grpcPorts(Number(process.env.SYSTEM_PORT_BASE || 3100))[name],mutualTLS:true}}:{}) }));
  if(name==='clients') app.post('/internal/address-location',async(req,res)=>{
    ensure(req.serviceActor==='orders',403,'DEPENDENCY_DENIED','La consulta de ubicación requiere pedidos.');
    const input=unpack(req.body.payload);
    const address=parse(searchInput.extend({validationId:z.string().regex(/^[a-f\d]{64}$/),validationConfirmed:z.literal(true)}).strip(),input?.address);
    const point=await verifiedLocation(db,address,oid(String(input.userId)),input.ticket?{ticket:input.ticket}:undefined);
    res.json({payload:pack(point)});
  });
  if (name === 'clients') app.post('/internal/access-context', async (req, res) => {
    ensure(['entry','graphql','orders','inventory','payments','dispatch','billing','reporting'].includes(req.serviceActor), 403, 'DEPENDENCY_DENIED', 'La consulta de acceso requiere un consumidor autorizado.');
    const input = unpack(req.body.payload);
    ensure(typeof input?.sid === 'string' && input.sid.length <= 256, 400, 'SESSION_INVALID', 'La sesión no es válida.');
    const identity = await sessionContext({ cookies: { sid: input.sid } }, null, db);
    const { user, session } = identity;
    res.json({ payload: pack({
      user: user ? { _id: user._id, role: user.role, active: user.active, emailVerified: user.emailVerified, activationStatus: user.activationStatus,...(req.serviceActor==='orders'?{name:user.name,email:user.email}:{}) } : null,
      session: session ? { csrfToken: session.csrfToken } : null
    }) });
  });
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
  if (name === 'inventory') app.post('/internal/stock-check', async (req, res) => {
    ensure(req.serviceActor === 'orders', 403, 'DEPENDENCY_DENIED', 'La consulta de stock requiere pedidos.');
    res.json({payload:pack(await checkBulkStock(db,unpack(req.body.payload),()=>req.aborted))});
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
    const source = event.type === 'receipts.issued' ? 'billing' : event.type?.split('.')[0];
    ensure(event.source === req.serviceActor && event.source === source && event.targets?.includes(name) && eventTargets[event.type]?.includes(name), 403, 'EVENT_SOURCE_INVALID', 'Origen de evento no autorizado.');
    await consumeEvent(context, event); res.json({ payload: pack(true) });
  });
  app.use(createApp({ db, client, adapters, cards, rateLimits: false, system: name, systemDependencies }));
  app.use((error, req, res, next) => res.status(error.status || 500).json({ failure: serializeError(error) }));
  const stopWorker = workers ? startWorker(context) : () => {};
  return { app, db, client, transport, close:()=>{stopWorker();grpc.close();} };
}
