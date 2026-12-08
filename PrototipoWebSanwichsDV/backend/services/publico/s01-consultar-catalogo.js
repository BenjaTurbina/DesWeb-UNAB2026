import { filters, parse, escapeRegex, paginated, oid } from '../../lib/validation.js';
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
  if (!admin && q.branchId) {
    const branch = await ctx.db.collection('branches').findOne({ _id: oid(q.branchId), active: true });
    ensure(branch, 422, 'REFERENCE_INVALID', 'La sucursal seleccionada no está disponible.');
    const levelIds = response.data.map(product => `${branch._id}:${product.id}`);
    const levels = await ctx.db.collection('inventoryLevels').find({ _id: { $in: levelIds } }).toArray();
    const byId = new Map(levels.map(level => [level._id, level]));
    response.data = response.data.map(product => {
      const level = byId.get(`${branch._id}:${product.id}`), branchAvailableQuantity = Math.max(0, level?.quantity ?? 0);
      const branchAvailable = branchAvailableQuantity > 0;
      return { ...product, available: product.available && branchAvailable, branchAvailable, branchAvailableQuantity };
    });
  }
  return result(response.data, 200, response.meta);
}
