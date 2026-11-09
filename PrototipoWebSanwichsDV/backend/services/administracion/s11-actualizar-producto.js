import { parse, productEditable, oid } from '../../lib/validation.js';
import { ensure, result } from '../../lib/errors.js';
import { productDTO } from '../../lib/dto.js';
import { processImage } from '../../domain/catalog.js';
import { transaction } from '../../db.js';
import { auditChange } from '../../access/audit.js';

export default async function actualizarProducto(ctx) {
  const _id = oid(ctx.req.params.productId), data = parse(productEditable, ctx.req.body);
  const product = await ctx.db.collection('products').findOne({ _id });
  ensure(product, 404, 'RESOURCE_NOT_FOUND', 'El producto no está disponible.');
  // Permite conservar la imagen del producto o procesar una nueva antes de guardar los cambios.
  const image = await processImage(ctx, data.image, product);
  return transaction(ctx, async session => {
    const updated = await ctx.db.collection('products').findOneAndUpdate({ _id }, { $set: { ...data, image, updatedAt: new Date() } }, { returnDocument: 'after', session });
    ensure(updated, 404, 'RESOURCE_NOT_FOUND', 'El producto no está disponible.');
    await auditChange(ctx, 'S11', _id, Object.keys(data), session);
    return result({ product: productDTO(updated, true) });
  });
}
