import { parse, filters, roles } from '../../lib/validation.js';
import { teamDTO } from '../../lib/dto.js';
import { result } from '../../lib/errors.js';

export default async function consultarUsuarios(ctx) {
  const q = parse(filters.users, ctx.req.query, 'query');
  // Filtra las cuentas del equipo y devuelve solo la página solicitada.
  const filter = { role: q.role || { $in: roles } };
  if (q.active !== undefined) filter.active = q.active;
  const term=q.q?.toLocaleLowerCase('es');
  const values=(await ctx.db.collection('users').find(filter).sort({_id:1}).toArray()).filter(user=>!term || [user.name,user.email].some(value=>value.toLocaleLowerCase('es').includes(term)));
  return result(values.slice((q.page-1)*q.limit,q.page*q.limit).map(teamDTO),200,{page:q.page,limit:q.limit,total:values.length,totalPages:Math.ceil(values.length/q.limit)});
}
