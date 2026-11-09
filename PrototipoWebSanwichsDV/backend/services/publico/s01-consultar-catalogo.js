import { filters, parse, escapeRegex, paginated } from '../../lib/validation.js';
import { requireRoles } from '../../lib/security.js';
import { ensure, result } from '../../lib/errors.js';
import { productDTO } from '../../lib/dto.js';

export default async function consultarCatalogo(ctx) {
  const q = parse(filters.products, ctx.req.query, 'query');
  const admin = q.scope === 'admin';
  if (admin) requireRoles(ctx, ['administrator', 'owner']);
  else ensure(q.visible === undefined && q.available !== false, 400, 'VALIDATION_ERROR', 'El catálogo público solo muestra productos visibles y disponibles. Usa el catálogo administrativo para otros estados.');
  // El menú muestra productos visibles y disponibles; el panel puede consultar otros estados.
  const filter = admin ? {} : { visible: true, available: q.available ?? true };
  for (const key of ['available', 'category']) if (q[key] !== undefined) filter[key] = q[key];
  if (admin && q.visible !== undefined) filter.visible = q.visible;
  if (q.tags) filter.tags = { $all: q.tags };
  if (q.q) filter.$or = ['name', 'tags'].map(key => ({ [key]: { $regex: escapeRegex(q.q), $options: 'i' } }));
  const response = await paginated(ctx.db.collection('products'), q, filter, p => productDTO(p, admin), { displayOrder: 1, createdAt: 1, _id: 1 });
  return result(response.data, 200, response.meta);
}
