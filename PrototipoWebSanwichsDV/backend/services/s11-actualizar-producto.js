import { parse, productEditable, oid } from '../lib/validation.js';
import { ensure, result } from '../lib/errors.js';
import { productDTO } from '../lib/dto.js';
import { processImage } from '../domain/catalog.js';

export default async function actualizarProducto(ctx) {
  const _id = oid(ctx.req.params.productId), data = parse(productEditable, ctx.req.body);
  const product = await ctx.db.collection('products').findOne({ _id });
  ensure(product, 404, 'RESOURCE_NOT_FOUND', 'El producto no está disponible.');
  const image = await processImage(ctx, data.image, product);
  const updated = await ctx.db.collection('products').findOneAndUpdate({ _id }, { $set: { ...data, image, updatedAt: new Date() } }, { returnDocument: 'after' });
  return result({ product: productDTO(updated, true) });
}
