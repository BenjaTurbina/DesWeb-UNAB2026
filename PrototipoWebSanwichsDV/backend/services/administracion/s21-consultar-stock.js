import { z } from 'zod';
import { parse, id, oid } from '../../lib/validation.js';
import { ensure, result } from '../../lib/errors.js';

export default async function consultarStock(ctx) {
  const query = parse(z.strictObject({ branchId: id }), ctx.req.query, 'query');
  const branchId = oid(query.branchId);
  const branch = await ctx.db.collection('branches').findOne({ _id: branchId, active: true });
  ensure(branch, 404, 'RESOURCE_NOT_FOUND', 'La sucursal no está disponible.');

  const [products, levels] = await Promise.all([
    ctx.db.collection('products').find({}).sort({ displayOrder: 1, createdAt: 1, _id: 1 }).toArray(),
    ctx.db.collection('inventoryLevels').find({ branchId }).toArray()
  ]);
  const byProduct = new Map(levels.map(level => [level.productId.toHexString(), level]));
  const items = products.map(product => {
    const level = byProduct.get(product._id.toHexString());
    return {
      productId: product._id.toHexString(), name: product.name, category: product.category,
      image: product.image?.url || null, visible: product.visible, catalogAvailable: product.available,
      configured: Boolean(level), quantity: level?.quantity ?? 0, reserved: level?.reserved ?? 0
    };
  });
  return result({ branch: { id: branch._id.toHexString(), name: branch.name }, items });
}
