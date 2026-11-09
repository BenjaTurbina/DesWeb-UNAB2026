import { parse, userEditable, oid, roles } from '../../lib/validation.js';
import { teamDTO } from '../../lib/dto.js';
import { ensure, result } from '../../lib/errors.js';
import { transaction } from '../../db.js';
import { auditChange } from '../../access/audit.js';

export default async function actualizarUsuario(ctx) {
  const data = parse(userEditable, ctx.req.body), _id = oid(ctx.req.params.userId);
  return transaction(ctx, async session => {
    // Este registro coordina los cambios para que siempre quede un administrador habilitado.
    await ctx.db.collection('guards').updateOne({ _id: 'administrators' }, { $inc: { revision: 1 } }, { session });
    const existing = await ctx.db.collection('users').findOne({ _id, role: { $in: roles } }, { session });
    ensure(existing, 404, 'RESOURCE_NOT_FOUND', 'La cuenta del equipo no está disponible.');
    const changedEmail = existing.email !== data.email;
    const updated = await ctx.db.collection('users').findOneAndUpdate({ _id }, { $set: { ...data, ...(changedEmail ? { emailVerified: false, activationStatus: 'pending' } : {}), updatedAt: new Date() } }, { session, returnDocument: 'after' });
    const enabled = await ctx.db.collection('users').countDocuments({ role: 'administrator', active: true, emailVerified: true, activationStatus: 'ready', passwordHash: { $type: 'string' } }, { session });
    ensure(enabled > 0, 409, 'LAST_ADMIN_REQUIRED', 'Debe quedar al menos un administrador habilitado.');
    if (changedEmail) await ctx.db.collection('jobs').updateOne({ type: 'activate_staff', resourceId: _id }, { $set: { status: 'queued', generation: new Date(), createdAt: new Date() } }, { upsert: true, session });
    // Cierra las sesiones abiertas si cambia el correo, el rol o el acceso de la cuenta.
    if (!updated.active || changedEmail || existing.role !== data.role) await ctx.db.collection('sessions').deleteMany({ userId: _id }, { session });
    await auditChange(ctx, 'S17', _id, Object.keys(data).filter(key => data[key] !== existing[key]), session);
    return result({ user: teamDTO(updated) });
  });
}
