import { parse, filters, paginated, escapeRegex, roles } from '../lib/validation.js';
import { teamDTO } from '../lib/dto.js';
import { result } from '../lib/errors.js';

export default async function consultarUsuarios(ctx) {
  const q = parse(filters.users, ctx.req.query, 'query');
  const filter = { role: q.role || { $in: roles } };
  if (q.active !== undefined) filter.active = q.active;
  if (q.q) filter.$or = ['name', 'email'].map(key => ({ [key]: { $regex: escapeRegex(q.q), $options: 'i' } }));
  const response = await paginated(ctx.db.collection('users'), q, filter, teamDTO);
  return result(response.data, 200, response.meta);
}
