import { z } from 'zod';
import { parse, id, oid } from '../../lib/validation.js';
import { ensure, result } from '../../lib/errors.js';
import { transaction } from '../../db.js';
import { auditChange } from '../../access/audit.js';

const adjustment = z.strictObject({
  branchId: id,
  productId: id,
  delta: z.number().int().min(-10000).max(10000).refine(value => value !== 0)
});

export default async function ajustarStock(ctx) {
  const data = parse(adjustment, ctx.req.body);
  const branchId = oid(data.branchId), productId = oid(data.productId);
  return transaction(ctx, async session => {
    const branch = await ctx.db.collection('branches').findOne({ _id: branchId, active: true }, { session });
    const product = await ctx.db.collection('products').findOne({ _id: productId }, { session });
    ensure(branch, 404, 'RESOURCE_NOT_FOUND', 'La sucursal no está disponible.');
    ensure(product, 404, 'RESOURCE_NOT_FOUND', 'El producto no está disponible.');

    const key = `${branchId}:${productId}`;
    const level = await ctx.db.collection('inventoryLevels').findOneAndUpdate(
      { _id: key, ...(data.delta < 0 ? { quantity: { $gte: -data.delta } } : {}) },
      {
        $setOnInsert: { productId, branchId, reserved: 0 },
        $inc: { quantity: data.delta },
        $set: { updatedAt: new Date() }
      },
      { upsert: data.delta > 0, returnDocument: 'after', session }
    );
    ensure(level, 409, 'STOCK_ADJUSTMENT_CONFLICT', 'El stock cambió o no hay suficientes unidades disponibles para descontar.');
    await auditChange(ctx, 'S22', key, ['quantity', 'reserved'], session);
    return result({ item: {
      productId: product._id.toHexString(), name: product.name,
      quantity: level.quantity, reserved: level.reserved ?? 0, configured: true
    } });
  });
}
