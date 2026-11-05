import { ObjectId } from 'mongodb';
import { eventTargets } from './registry.js';

export async function enqueueEvent(ctx, type, resourceId, data, session) {
  const targets = eventTargets[type] || [];
  for (const target of targets) await ctx.db.collection('integrationOutbox').updateOne(
    { eventKey: `${type}:${resourceId}`, target },
    { $setOnInsert: { _id: new ObjectId(), source: ctx.system || (type.startsWith('payments.') ? 'payments' : 'orders'), type, resourceId, data, targets: [target], status: 'queued', attempts: 0, nextAttemptAt: new Date(), createdAt: new Date() } },
    { upsert: true, ...(session ? { session } : {}) }
  );
}
