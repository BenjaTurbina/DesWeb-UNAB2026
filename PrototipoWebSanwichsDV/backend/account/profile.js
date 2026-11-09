import { z } from 'zod';
import { parse, text, address } from '../lib/validation.js';
import { ensure, result } from '../lib/errors.js';
import { sessionDTO } from '../lib/dto.js';
import { newSession } from '../lib/security.js';
import { transaction } from '../db.js';
import { verifiedLocation } from '../geocoding/service.js';
import { geoapifySelected } from '../geocoding/geoapify.js';

export async function updateProfile(ctx) {
  const input = parse(z.strictObject({ name: text(3, 100), address: address.optional() }), ctx.req.body);
  // El cliente puede actualizar su dirección; las cuentas del equipo solo modifican el nombre.
  const isClient = ctx.user.role === 'client';
  ensure(isClient ? Boolean(input.address) : input.address === undefined, 422, 'VALIDATION_ERROR', isClient ? 'Completa tu dirección de entrega.' : 'La dirección de entrega corresponde a cuentas de cliente.');
  return transaction(ctx, async session => {
    if(isClient && input.address.validationId) {
      const point=await verifiedLocation(ctx.db,input.address,ctx.user._id,session);
      input.address={...input.address,coordinates:{latitude:point.latitude,longitude:point.longitude,source:'geoapify',confirmed:true},validationLabel:point.label};
    } else ensure(!isClient || !geoapifySelected() || !input.address.coordinates,422,'ADDRESS_VALIDATION_REQUIRED','Valida la dirección antes de guardar un punto de entrega.');
    const client = isClient ? await ctx.db.collection('clients').findOneAndUpdate({ _id: ctx.user._id }, { $set: { address: input.address } }, { session, returnDocument: 'after' }) : null;
    ensure(!isClient || client, 409, 'CLIENT_PROFILE_MISSING', 'Tu cuenta no tiene un perfil de cliente completo.');
    const user = await ctx.db.collection('users').findOneAndUpdate({ _id: ctx.user._id }, { $set: { name: input.name, updatedAt: new Date() } }, { session, returnDocument: 'after' });
    return result({ user: sessionDTO(user, client) });
  });
}

export async function logout(ctx) {
  parse(z.strictObject({}), ctx.req.body);
  // Reemplaza la sesión autenticada por una de visitante y entrega un token nuevo.
  const session = await newSession(ctx);
  return result({ authenticated: false, user: null, csrfToken: session.csrfToken });
}
