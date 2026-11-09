import { ObjectId } from 'mongodb';
import { eventTargets } from './registry.js';
import { projectEvent } from '../reporting/projections.js';

// Guarda los avisos pendientes de envío para que puedan reintentarse si otro servicio está caído.
export async function enqueueEvent(ctx, type, resourceId, data, session) {
  const targets = eventTargets[type] || [];
  if (!ctx.db.isRemoteRepository && targets.includes('reporting')) await projectEvent(ctx.db, { type, data }, session);
  for (const target of targets) await ctx.db.collection('integrationOutbox').updateOne(
    { eventKey: `${type}:${resourceId}`, target },
    { $setOnInsert: { _id: new ObjectId(), source: ctx.system || (type.startsWith('payments.') ? 'payments' : type.startsWith('receipts.') ? 'billing' : 'orders'), type, resourceId, data: target === 'reporting' ? data : Object.fromEntries(Object.entries(data).filter(([key]) => !['sale','receipt'].includes(key))), targets: [target], status: 'queued', attempts: 0, nextAttemptAt: new Date(), createdAt: new Date() } },
    { upsert: true, ...(session ? { session } : {}) }
  );
}
