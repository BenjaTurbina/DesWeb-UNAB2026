import { MongoClient } from 'mongodb';
import { config } from './config.js';
import { prepareCatalogOrder } from './domain/catalog.js';
import { DataProtector } from './privacy/data-keys.js';
import { protectedDatabase } from './privacy/database.js';
import { migratePersonalData } from './privacy/migration.js';
import { ensure } from './lib/errors.js';

export function validatePersistenceOptions(options,production=config.production) {
  if(!production) return;
  ensure(options.credentials?.username && options.credentials?.password,503,'DATABASE_AUTH_REQUIRED','MongoDB requiere una credencial privada de almacenamiento en producción.');
  ensure(options.tls===true,503,'DATABASE_TLS_REQUIRED','La conexión a MongoDB requiere TLS en producción.');
}

// Abre la conexión y prepara el cifrado de los datos personales que guarda la aplicación.
export async function connectDatabase(database = config.database, uri = config.mongoUri,{migrate=false}={}) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000 });
  validatePersistenceOptions(client.options);
  await client.connect();
  const rawDb = client.db(database);
  await rawDb.command({ ping: 1 });
  try {
    const protector=await DataProtector.local(database);
    if(migrate) await migratePersonalData(rawDb,client,protector);
    return { db:protectedDatabase(rawDb,protector), client,rawDb };
  } catch(error) {await client.close();throw error;}
}

// Crea índices para las búsquedas, los datos únicos y los registros que vencen automáticamente.
export async function createIndexes(db) {
  const indexes = {
    users: [[{ email: 1 }, { unique: true }]],
    clients: [[{ run: 1 }, { unique: true }]],
    products: [[{ sourceKey: 1 }, { unique: true, sparse: true }], [{ visible: 1, available: 1, category: 1 }, {}]],
    sessions: [[{ tokenHash: 1 }, { unique: true }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
    quotes: [[{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
    orders: [[{ number: 1 }, { unique: true }], [{ status: 1, receivedAt: 1 }, {}]],
    payments: [[{ orderId: 1 }, { unique: true, partialFilterExpression: { active: true } }], [{ providerTokenHash: 1 }, { unique: true, sparse: true }]],
    sales: [[{ orderId: 1 }, { unique: true }], [{ paymentId: 1 }, { unique: true }], [{ cashierId: 1, confirmedAt: -1, _id: -1 }, {}]],
    cashRegisters: [[{ cashierId: 1, active: 1 }, {}]],
    paymentEvents: [[{ provider: 1, providerEventId: 1 }, { unique: true }]],
    receipts: [[{ saleId: 1 }, { unique: true }], [{ number: 1 }, { unique: true }]],
    jobs: [[{ type: 1, resourceId: 1 }, { unique: true }]],
    idempotency: [[{ actor: 1, service: 1, key: 1 }, { unique: true }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
    recoveryRequests: [[{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
    savedPaymentMethods: [[{ userId: 1 }, { unique: true }]],
    cardEnrollments: [[{ userId: 1 }, { unique: true, partialFilterExpression: { active: true } }], [{ tokenHash: 1 }, { unique: true, sparse: true }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
    stockReservations: [[{ orderId: 1 }, { unique: true }]],
    dispatchEvents: [[{sequence:1},{unique:true}],[{branchId:1,sequence:1},{}]],
    daily_sales_summary: [[{ kind: 1, day: 1, bucket: 1 }, {}]],
    reportingSales: [[{ confirmedAt: -1, _id: -1 }, {}], [{ saleId: 1 }, { unique: true, sparse: true }]],
    reportingReceipts: [[{ issuedAt: -1, _id: -1 }, {}], [{ saleId: 1 }, { unique: true }]],
    accountChallenges: [[{ tokenHash: 1 }, { unique: true }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
    emailVerificationRequests: [[{ requestHash: 1 }, { unique: true }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
    geocodingCache: [[{expiresAt:1},{expireAfterSeconds:0}]],
    geocodingUsage: [[{expiresAt:1},{expireAfterSeconds:0}]],
    addressValidations: [[{tokenHash:1},{unique:true}],[{expiresAt:1},{expireAfterSeconds:0}],[{userId:1,addressKey:1},{}]],
    integrationOutbox: [[{ eventKey: 1, target: 1 }, { unique: true }]]
  };
  for (const [collection, definitions] of Object.entries(indexes)) {
    for (const [keys, options] of definitions) await db.collection(collection).createIndex(keys, options);
  }
  for (const name of ['clients','inventory','orders','payments','dispatch','billing','reporting']) {
    await db.collection(`${name}_integrationOutbox`).createIndex({ eventKey: 1, target: 1 }, { unique: true });
    await db.collection(`${name}_integrationOutbox`).createIndex({ status: 1, nextAttemptAt: 1 });
    await db.collection(`${name}_auditEvents`).createIndex({ resourceId: 1, recordedAt: 1 });
  }
  await db.collection('guards').updateOne({ _id: 'administrators' }, { $setOnInsert: { revision: 0 } }, { upsert: true });
  await prepareCatalogOrder(db);
}

// Agrupa los cambios: si alguno falla, MongoDB revierte la operación completa.
export async function transaction(ctx, work) {
  const session = ctx.client.startSession();
  try { return await session.withTransaction(() => work(session)); }
  finally { await session.endSession(); }
}
