import { parse, userEditable } from '../../lib/validation.js';
import { teamDTO } from '../../lib/dto.js';
import { result } from '../../lib/errors.js';
import { transaction } from '../../db.js';
import { auditChange } from '../../access/audit.js';

export default async function crearUsuario(ctx) {
  const data = parse(userEditable, ctx.req.body);
  const user = { ...data, activationStatus: 'pending', emailVerified: false, createdAt: new Date(), updatedAt: new Date() };
  // La cuenta queda pendiente hasta que su titular confirme el correo y cree su contraseña.
  return transaction(ctx, async session => {
    const inserted = await ctx.db.collection('users').insertOne(user, { session });
    await ctx.db.collection('jobs').insertOne({ type: 'activate_staff', resourceId: inserted.insertedId, status: 'queued', createdAt: new Date() }, { session });
    await auditChange(ctx, 'S16', inserted.insertedId, ['name', 'email', 'role', 'active'], session);
    return result({ user: teamDTO({ ...user, _id: inserted.insertedId }) }, 201);
  });
}
