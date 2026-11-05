import { MongoClient } from 'mongodb';
import { config } from './config.js';
import { prepareCatalogOrder } from './domain/catalog.js';

export async function connectDatabase(database = config.database, uri = config.mongoUri) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000 });
  await client.connect();
  const db = client.db(database);
  await db.command({ ping: 1 });
  return { db, client };
}

export async function createIndexes(db) {
  const indexes = {
    users: [[{ email: 1 }, { unique: true }]],
    clients: [[{ run: 1 }, { unique: true }]],
    products: [[{ sourceKey: 1 }, { unique: true, sparse: true }], [{ visible: 1, available: 1, category: 1 }, {}]],
    sessions: [[{ tokenHash: 1 }, { unique: true }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
    quotes: [[{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
    orders: [[{ number: 1 }, { unique: true }], [{ status: 1, receivedAt: 1 }, {}]],
    payments: [[{ orderId: 1 }, { unique: true, partialFilterExpression: { active: true } }], [{ providerTokenHash: 1 }, { unique: true, sparse: true }]],
    sales: [[{ orderId: 1 }, { unique: true }], [{ paymentId: 1 }, { unique: true }]],
    paymentEvents: [[{ provider: 1, providerEventId: 1 }, { unique: true }]],
    receipts: [[{ saleId: 1 }, { unique: true }], [{ number: 1 }, { unique: true }]],
    jobs: [[{ type: 1, resourceId: 1 }, { unique: true }]],
    idempotency: [[{ actor: 1, service: 1, key: 1 }, { unique: true }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
    recoveryRequests: [[{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
    savedPaymentMethods: [[{ userId: 1 }, { unique: true }]],
    cardEnrollments: [[{ userId: 1 }, { unique: true, partialFilterExpression: { active: true } }], [{ tokenHash: 1 }, { unique: true, sparse: true }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
    stockReservations: [[{ orderId: 1 }, { unique: true }]],
    accountChallenges: [[{ tokenHash: 1 }, { unique: true }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
    integrationOutbox: [[{ eventKey: 1, target: 1 }, { unique: true }]]
  };
  for (const [collection, definitions] of Object.entries(indexes)) {
    for (const [keys, options] of definitions) await db.collection(collection).createIndex(keys, options);
  }
  for (const name of ['clients','inventory','orders','payments','dispatch','billing']) {
    await db.collection(`${name}_integrationOutbox`).createIndex({ eventKey: 1, target: 1 }, { unique: true });
    await db.collection(`${name}_integrationOutbox`).createIndex({ status: 1, nextAttemptAt: 1 });
  }
  await db.collection('guards').updateOne({ _id: 'administrators' }, { $setOnInsert: { revision: 0 } }, { upsert: true });
  await prepareCatalogOrder(db);
}

export async function transaction(ctx, work) {
  const session = ctx.client.startSession();
  try { return await session.withTransaction(() => work(session)); }
  finally { await session.endSession(); }
}
