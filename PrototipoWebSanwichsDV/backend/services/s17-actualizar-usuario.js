import { parse, userEditable, oid, roles } from '../lib/validation.js';
import { teamDTO } from '../lib/dto.js';
import { ensure, result } from '../lib/errors.js';
import { transaction } from '../db.js';

export default async function actualizarUsuario(ctx) {
  const data = parse(userEditable, ctx.req.body), _id = oid(ctx.req.params.userId);
  return transaction(ctx, async session => {
    // Todos los cambios de administradores compiten por este documento para evitar carreras.
    await ctx.db.collection('guards').updateOne({ _id: 'administrators' }, { $inc: { revision: 1 } }, { session });
    const existing = await ctx.db.collection('users').findOne({ _id, role: { $in: roles } }, { session });
    ensure(existing, 404, 'RESOURCE_NOT_FOUND', 'La cuenta del equipo no está disponible.');
    const changedEmail = existing.email !== data.email;
    const updated = await ctx.db.collection('users').findOneAndUpdate({ _id }, { $set: { ...data, ...(changedEmail ? { emailVerified: false, activationStatus: 'pending' } : {}), updatedAt: new Date() } }, { session, returnDocument: 'after' });
    const enabled = await ctx.db.collection('users').countDocuments({ role: 'administrator', active: true, emailVerified: true, activationStatus: 'ready', passwordHash: { $type: 'string' } }, { session });
    ensure(enabled > 0, 409, 'LAST_ADMIN_REQUIRED', 'Debe quedar al menos un administrador habilitado.');
    if (changedEmail) await ctx.db.collection('jobs').updateOne({ type: 'activate_staff', resourceId: _id }, { $set: { status: 'queued', generation: new Date(), createdAt: new Date() } }, { upsert: true, session });
    if (!updated.active || changedEmail || existing.role !== data.role) await ctx.db.collection('sessions').deleteMany({ userId: _id }, { session });
    return result({ user: teamDTO(updated) });
  });
}
