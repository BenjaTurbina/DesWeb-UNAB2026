// Guarda quién hizo el cambio, cuándo lo hizo y qué campos modificó.
export async function auditChange(ctx, service, resourceId, fields, session) {
  await ctx.db.collection('auditEvents').insertOne({
    service, resourceId, actorId: ctx.user?._id || null,
    actorRole: ctx.user?.role || ctx.serviceIdentity || ctx.system,
    fields, requestId: ctx.req.requestId, recordedAt: new Date()
  }, { session });
}
