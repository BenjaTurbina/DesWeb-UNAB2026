import { accountReady, newSession } from '../../lib/security.js';
import { result } from '../../lib/errors.js';
import { sessionDTO } from '../../lib/dto.js';

export default async function consultarSesion(ctx) {
  // También se crea una sesión para visitantes, necesaria para enviar los formularios.
  if (!ctx.session) await newSession(ctx);
  const enabled = accountReady(ctx.user);
  const client = enabled && ctx.user.role === 'client' ? await ctx.db.collection('clients').findOne({ _id: ctx.user._id }) : null;
  return result({ authenticated: Boolean(enabled), user: enabled ? sessionDTO(ctx.user, client) : null, csrfToken: ctx.session.csrfToken });
}
