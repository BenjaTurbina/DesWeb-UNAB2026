import { parse, userEditable } from '../lib/validation.js';
import { teamDTO } from '../lib/dto.js';
import { result } from '../lib/errors.js';

export default async function crearUsuario(ctx) {
  const data = parse(userEditable, ctx.req.body);
  const user = { ...data, activationStatus: 'pending', emailVerified: false, createdAt: new Date(), updatedAt: new Date() };
  const inserted = await ctx.db.collection('users').insertOne(user);
  await ctx.db.collection('jobs').insertOne({ type: 'activate_staff', resourceId: inserted.insertedId, status: 'queued', createdAt: new Date() });
  return result({ user: teamDTO({ ...user, _id: inserted.insertedId }) }, 201);
}
