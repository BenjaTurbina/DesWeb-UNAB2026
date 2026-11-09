import { collectionOwner, physicalCollection } from './registry.js';
import { ensure, ApiError } from '../lib/errors.js';

const reads = new Set(['findOne','find','countDocuments']);
const methods = new Set([...reads,'insertOne','updateOne','updateMany','findOneAndUpdate','deleteOne','deleteMany']);
function sessionArguments(args) {
  let ticket;
  const values = args.map(value => {
    if (!value || typeof value !== 'object' || !('session' in value)) return value;
    ticket = value.session?.ticket; const { session, ...rest } = value; return rest;
  });
  return { values, ticket };
}
// Envía cada consulta al servicio responsable de la colección, en lugar de abrir MongoDB aquí.
export function remoteDatabase(actor, transport) {
  const db = { isRemoteRepository: true, databaseName: process.env.MONGODB_DATABASE || 'sandwichdv', collection(collection) {
    const owner = collectionOwner(collection, actor);
    ensure(owner, 500, 'COLLECTION_OWNER_MISSING', 'La colección no tiene responsable.');
    const execute = async (method, args, cursor) => {
      const { values, ticket } = sessionArguments(args);
      const request = { collection, method, args: values, ticket, cursor };
      return owner === actor ? transport.rpc('storage', '/internal/storage', { ...request, owner }) : transport.rpc(owner, '/internal/repository', request);
    };
    return new Proxy({}, { get(_, method) {
      if (method === 'find') return (...args) => {
        const cursor = {}; const query = {
          sort(value) { cursor.sort = value; return query; }, skip(value) { cursor.skip = value; return query; }, limit(value) { cursor.limit = value; return query; },
          toArray: () => execute('find', args, cursor)
        }; return query;
      };
      if (!methods.has(method)) throw new Error(`Operación de repositorio no soportada: ${String(method)}`);
      return (...args) => execute(method, args);
    } });
  } };
  return db;
}
// Coordina el inicio, la confirmación y la cancelación de las transacciones con almacenamiento.
export function remoteClient(transport) {
  return { startSession() {
    const session = { ticket: null, async withTransaction(work) {
      const startedAt = Date.now();
      for (let attempt = 0; attempt < 10; attempt++) {
        session.ticket = await transport.rpc('storage', '/internal/transaction', { operation: 'begin' });
        try {
          const result = await work();
          for (let commit = 0;;commit++) {
            try { await transport.rpc('storage', '/internal/transaction', { operation: 'commit', ticket: session.ticket }); break; }
            catch (error) { if (commit < 4 && error.hasErrorLabel?.('UnknownTransactionCommitResult')) continue; throw error; }
          }
          return result;
        } catch (error) {
          await transport.rpc('storage', '/internal/transaction', { operation: 'abort', ticket: session.ticket }).catch(() => {});
          await transport.rpc('storage', '/internal/transaction', { operation: 'end', ticket: session.ticket }).catch(() => {});
          session.ticket = null;
          if (error.hasErrorLabel?.('TransientTransactionError') || error.code === 112) {
            if (attempt < 9 && Date.now() - startedAt < 8000) {
              await new Promise(resolve => setTimeout(resolve, Math.min(200, 10 * 2 ** attempt) + Math.floor(Math.random() * 20)));
              continue;
            }
            throw new ApiError(409, 'TRANSACTION_BUSY', 'Hay otras operaciones simultáneas. Reintenta con la misma solicitud.');
          }
          throw error;
        }
      }
    }, async endSession() { if (session.ticket) await transport.rpc('storage', '/internal/transaction', { operation: 'end', ticket: session.ticket }).catch(() => {}); } };
    return session;
  } };
}
export async function executeRepository(db, request, session) {
  ensure(methods.has(request.method), 400, 'REPOSITORY_METHOD_INVALID', 'Operación de persistencia inválida.');
  const collection = db.collection(physicalCollection(request.collection, request.owner));
  const args = [...request.args];
  const optionIndex = ['updateOne','updateMany','findOneAndUpdate'].includes(request.method) ? 2 : 1;
  if (session) args[optionIndex] = { ...args[optionIndex], session };
  if (request.method !== 'find') return collection[request.method](...args);
  let query = collection.find(...args);
  if (request.cursor?.sort) query = query.sort(request.cursor.sort);
  if (request.cursor?.skip) query = query.skip(request.cursor.skip);
  if (request.cursor?.limit) query = query.limit(request.cursor.limit);
  return query.toArray();
}
export function dependencyWriteAllowed(caller, collection, method, args) {
  if (reads.has(method)) return true;
  if (method !== 'updateOne' || !args[0]?._id?.toHexString || args[2]?.upsert) return false;
  const update = args[1], keys = Object.keys(update);
  if (caller === 'orders' && collection === 'products') return keys.length === 1 && keys[0] === '$inc' && Object.keys(update.$inc).length === 1 && update.$inc.checkoutRevision === 1;
  if (caller === 'payments' && collection === 'orders') return keys.every(key => ['$inc','$set'].includes(key)) && Object.keys(update.$inc || {}).every(key => key === 'revision') && update.$inc?.revision === 1 && Object.keys(update.$set || {}).every(key => ['status','paymentId'].includes(key)) && (!update.$set?.status || update.$set.status === 'payment_confirmed');
  return false;
}
