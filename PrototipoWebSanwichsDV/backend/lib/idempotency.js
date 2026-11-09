import { createHash } from 'node:crypto';
import { z } from 'zod';
import { parse } from './validation.js';
import { ensure } from './errors.js';
import { transaction } from '../db.js';

function canonical(value) {
  if (value?.toHexString) return value.toHexString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}
export function fingerprint(value) { return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex'); }
// La misma clave y los mismos datos devuelven la respuesta guardada, sin repetir la operación.
export async function idempotent(ctx, service, payload, work) {
  const key = parse(z.uuidv4(), ctx.req.get('Idempotency-Key'), 'header');
  const actor = ctx.serviceIdentity || ctx.user._id.toHexString();
  const filter = { actor, service, key };
  const digest = fingerprint(payload);
  const execute = () => transaction(ctx, async session => {
    const existing = await ctx.db.collection('idempotency').findOne(filter, { session });
    if (existing) {
      ensure(existing.digest === digest, 409, 'IDEMPOTENCY_CONFLICT', 'Esta clave ya corresponde a otra solicitud.');
      return { ...existing.response, status: existing.response.status === 201 ? 200 : existing.response.status, replayed: true };
    }
    const response = await work(session);
    await ctx.db.collection('idempotency').insertOne({ ...filter, digest, response, expiresAt: new Date(Date.now() + 48 * 3600000) }, { session });
    return response;
  });
  try { return await execute(); }
  catch (error) { if (error.code === 11000) return execute(); throw error; }
}
