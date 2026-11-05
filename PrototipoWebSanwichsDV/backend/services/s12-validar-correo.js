import { z } from 'zod';
import { parse, email } from '../lib/validation.js';
import { result } from '../lib/errors.js';

export default async function validarCorreo(ctx) {
  const data = parse(z.strictObject({ email }), ctx.req.body);
  const checked = await ctx.adapters.validateEmail(data.email);
  return result({ email: data.email, ...checked, checkedAt: new Date() });
}
